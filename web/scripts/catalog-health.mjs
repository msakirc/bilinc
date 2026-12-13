// Throwaway MANUAL health check for the AWS catalog. NOTE: the Sentinel daemon uses the
// PARAMETERIZED port at scripts/sentinel/probes/canary.mjs (makeCanary({table})); this file
// keeps its hardcoded table for one-off human runs. Keep the two in sync if you change probe logic.
// Throwaway health check for the AWS catalog (DynamoDB) + search (Lambda proxy)
// backend. Standalone ESM — inlines the same Cognito-unauth + SigV4 + DynamoDB
// logic as web/src/lib/* so we don't have to do TS<->ESM interop. Hardcodes the
// PUBLIC unauth NEXT_PUBLIC_* values.
//
// Run:  node scripts/catalog-health.mjs   (from web/)

import { SignatureV4 } from '@smithy/signature-v4';
import { Sha256 } from '@aws-crypto/sha256-js';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-providers';

const AWS_REGION = 'eu-central-1';
const COGNITO_IDENTITY_POOL_ID = 'eu-central-1:00000000-0000-0000-0000-000000000000';
const DYNAMODB_TABLE = 'bilinc-catalog-v2';
const SEARCH_URL = 'https://<search-proxy-id>.lambda-url.eu-central-1.on.aws/';

// ─── Cognito unauth creds (plain fetch) ─────────────────────────────
let _credsCache = null;
async function cognitoUnauthCredentials() {
  if (_credsCache && _credsCache.expiresAt - 60_000 > Date.now()) return _credsCache.value;
  const endpoint = `https://cognito-identity.${AWS_REGION}.amazonaws.com/`;
  const post = async (target, body) => {
    const r = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-amz-json-1.1',
        'x-amz-target': `AWSCognitoIdentityService.${target}`,
      },
      body: JSON.stringify(body),
    });
    if (!r.ok) throw new Error(`Cognito ${target} ${r.status}: ${await r.text()}`);
    return r.json();
  };
  const { IdentityId } = await post('GetId', { IdentityPoolId: COGNITO_IDENTITY_POOL_ID });
  const { Credentials } = await post('GetCredentialsForIdentity', { IdentityId });
  const value = {
    accessKeyId: Credentials.AccessKeyId,
    secretAccessKey: Credentials.SecretKey,
    sessionToken: Credentials.SessionToken,
  };
  const expMs = Credentials.Expiration ? Number(Credentials.Expiration) * 1000 : Date.now() + 3_000_000;
  _credsCache = { value, expiresAt: expMs };
  return value;
}

// ─── Search proxy (SigV4 POST) ──────────────────────────────────────
const signer = new SignatureV4({
  service: 'lambda',
  region: AWS_REGION,
  credentials: cognitoUnauthCredentials,
  sha256: Sha256,
});

async function callProxy(payload) {
  const url = new URL(SEARCH_URL);
  const body = JSON.stringify(payload);
  const signed = await signer.sign({
    method: 'POST',
    protocol: url.protocol,
    hostname: url.hostname,
    path: url.pathname || '/',
    headers: { host: url.hostname, 'content-type': 'application/json' },
    body,
  });
  const resp = await fetch(SEARCH_URL, { method: 'POST', headers: signed.headers, body });
  if (!resp.ok) throw new Error(`proxy HTTP ${resp.status} ${resp.statusText}: ${await resp.text()}`);
  const data = await resp.json();
  return data.results ?? [];
}

async function searchListings(query, opts = {}) {
  const { cityCode, entityType, categorySlug, limit = 20, offset = 0 } = opts;
  return callProxy({ op: 'search', q: query, cityCode, entityType, categorySlug, limit, offset });
}

// ─── DynamoDB ───────────────────────────────────────────────────────
const rawClient = new DynamoDBClient({
  region: AWS_REGION,
  credentials: fromCognitoIdentityPool({
    identityPoolId: COGNITO_IDENTITY_POOL_ID,
    clientConfig: { region: AWS_REGION },
  }),
});
const ddb = DynamoDBDocumentClient.from(rawClient, { marshallOptions: { removeUndefinedValues: true } });

function parseCard(item) {
  return {
    id: String(item.PK).replace('L#', ''),
    name: item.name,
    slug: item.slug,
    entityType: item.entityType,
    cityCode: item.cityCode,
    rating: Number(item.rating || 0),
    totalReviews: Number(item.totalReviews || 0),
    photos: item.photos,
  };
}
function parseListing(item) {
  return {
    ...item,
    id: String(item.PK).replace('L#', ''),
    parentId: item.parentId ? String(item.parentId).replace('L#', '') : undefined,
    rating: Number(item.rating || 0),
    totalReviews: Number(item.totalReviews || 0),
    latitude: item.latitude != null ? Number(item.latitude) : undefined,
    longitude: item.longitude != null ? Number(item.longitude) : undefined,
  };
}

async function getRecentByType(entityType, limit = 20) {
  const resp = await ddb.send(new QueryCommand({
    TableName: DYNAMODB_TABLE,
    IndexName: 'GSI3-type',
    KeyConditionExpression: 'GSI3PK = :pk',
    ExpressionAttributeValues: { ':pk': `TYPE#${entityType}` },
    ScanIndexForward: false,
    Limit: limit,
  }));
  return (resp.Items || []).map(parseCard);
}

async function getListing(id) {
  const resp = await ddb.send(new GetCommand({
    TableName: DYNAMODB_TABLE,
    Key: { PK: `L#${id}`, SK: 'META' },
  }));
  return resp.Item ? parseListing(resp.Item) : null;
}

// Probe the GSI4-parent index (brand->products/dealers browse). A successful query
// (even 0 items) proves the index EXISTS + is queryable; a ValidationException means the
// index was never provisioned / was dropped — so getBrandProducts would throw in prod even
// though catalog_serving now populates GSI4PK. See the 2026-07-14 Yeltek design §5.4.
async function queryBrandChildren(brandId, limit = 5) {
  const resp = await ddb.send(new QueryCommand({
    TableName: DYNAMODB_TABLE,
    IndexName: 'GSI4-parent',
    KeyConditionExpression: 'GSI4PK = :pk',
    ExpressionAttributeValues: { ':pk': `PARENT#L#${brandId}` },
    Limit: limit,
  }));
  return (resp.Items || []).map(parseCard);
}

// Resolve the ownership chain from a brand id (Tevo -> Demirçe -> Güç Holding),
// mirroring the reader walk. A populated chain proves the paid load carried the
// `owners` edges into serving items. Read-only; $0.
async function resolveOwnerChain(startId, maxDepth = 4) {
  const out = [];
  const visited = new Set([startId]);
  let node = await getListing(startId);
  let depth = 0;
  while (node && depth < maxDepth) {
    const owners = node.owners || [];
    // Match the production reader (ancestors.ts currentOwnerId) EXACTLY — no
    // `|| owners[0]` fallback. All-ended edges = no current owner = chain stops.
    // A fallback here would false-positive the post-load verification.
    const current = owners.find((o) => o.valid_to == null);
    const nextId = current && current.owner_id;
    if (!nextId || visited.has(nextId)) break;
    visited.add(nextId);
    node = await getListing(nextId);
    if (!node) break;
    out.push({ id: node.id, name: node.name, orgKind: node.orgKind });
    depth++;
  }
  return out;
}

// ─── Run ────────────────────────────────────────────────────────────
function hr(label) { console.log('\n' + '─'.repeat(8) + ' ' + label + ' ' + '─'.repeat(8)); }

(async () => {
  let searchOk = false, ddbOk = false, gsi4Ok = false, gsi4Present = false;

  // (a) search "Test"
  hr('(a) searchListings("Test")');
  try {
    const results = await searchListings('Test', { limit: 5 });
    console.log('count:', results.length);
    if (results[0]) console.log('sample:', JSON.stringify(results[0], null, 2));
    searchOk = true;
  } catch (e) {
    console.error('SEARCH ERROR:', e?.message || e);
  }

  // (b) getRecentByType("business", 3)
  hr('(b) getRecentByType("business", 3)');
  let firstId = null;
  try {
    const recent = await getRecentByType('business', 3);
    console.log('count:', recent.length);
    if (recent[0]) {
      console.log('sample:', JSON.stringify(recent[0], null, 2));
      firstId = recent[0].id;
    }
    ddbOk = true;
  } catch (e) {
    console.error('DDB getRecentByType ERROR:', e?.message || e);
  }

  // (c) getListing(thatId)
  hr('(c) getListing(firstId)');
  if (firstId) {
    try {
      const item = await getListing(firstId);
      console.log('id:', firstId, '->', item ? 'FOUND' : 'NULL');
      if (item) console.log('sample:', JSON.stringify(item, null, 2));
    } catch (e) {
      console.error('DDB getListing ERROR:', e?.message || e);
    }
  } else {
    console.log('skipped — no id from (b)');
  }

  // (d) GSI4-parent index probe (brand->products/dealers browse). Resolve a real brand id
  // first; fall back to a dummy PK (still proves the index exists — the query returns 0/200
  // rather than a ValidationException).
  hr('(d) GSI4-parent probe (getBrandProducts)');
  try {
    let brandId = null;
    const brands = await getRecentByType('brand', 1);
    if (brands[0]) brandId = brands[0].id;
    const children = await queryBrandChildren(brandId || 'nonexistent-brand-id', 5);
    gsi4Present = true;   // query succeeded -> index exists + is queryable
    gsi4Ok = brandId != null && children.length > 0;
    console.log('brand id:', brandId ?? '(none — used dummy PK)');
    console.log('index queryable:', gsi4Present, '| children returned:', children.length);
    if (children[0]) console.log('sample child:', JSON.stringify(children[0], null, 2));
    else console.log('note: 0 children — index exists but brand-graph not loaded yet (run the loader)');
  } catch (e) {
    const msg = e?.message || String(e);
    if (/ValidationException|specified index|does not have|GSI4/i.test(msg)) {
      console.error('GSI4-parent MISSING — index not provisioned/dropped; getBrandProducts would throw in prod:', msg);
    } else {
      console.error('DDB GSI4 probe ERROR:', msg);
    }
  }

  hr('(e) resolveOwnerChain(Tevo)');
  try {
    const brandHits = await searchListings('Tevo', { limit: 1 });
    if (brandHits[0]) {
      const chain = await resolveOwnerChain(brandHits[0].id);
      console.log('chain:', chain.map((c) => `${c.name} [${c.orgKind}]`).join(' -> ') || '(none — owners not loaded)');
    } else {
      console.log('Tevo not found (catalog not loaded yet?)');
    }
  } catch (e) {
    console.error('CHAIN PROBE ERROR:', e?.message || e);
  }

  hr('VERDICT');
  console.log('search reachable:', searchOk);
  console.log('dynamodb reachable:', ddbOk);
  console.log('GSI4-parent index present:', gsi4Present, gsi4Present ? '' : '(BLOCKS brand browse)');
  console.log('GSI4-parent has brand-graph data:', gsi4Ok, gsi4Ok ? '' : '(run the loader after provisioning)');
})();
