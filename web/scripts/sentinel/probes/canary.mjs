// web/scripts/sentinel/probes/canary.mjs
import { SignatureV4 } from '@smithy/signature-v4';
import { Sha256 } from '@aws-crypto/sha256-js';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { fromCognitoIdentityPool } from '@aws-sdk/credential-providers';

// Build a DynamoDB doc client + a search-proxy caller, both on Cognito-unauth creds,
// with the DynamoDB table PARAMETERIZED (catalog-health.mjs:16 hardcodes it).
export function makeCanary({ region, cognitoPoolId, searchUrl, table }) {
  let credsCache = null;
  async function cognitoCreds() {
    if (credsCache && credsCache.expiresAt - 60_000 > Date.now()) return credsCache.value;
    const endpoint = `https://cognito-identity.${region}.amazonaws.com/`;
    const post = async (target, body) => {
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/x-amz-json-1.1', 'x-amz-target': `AWSCognitoIdentityService.${target}` },
        body: JSON.stringify(body),
      });
      if (!r.ok) throw new Error(`Cognito ${target} ${r.status}: ${await r.text()}`);
      return r.json();
    };
    const { IdentityId } = await post('GetId', { IdentityPoolId: cognitoPoolId });
    const { Credentials } = await post('GetCredentialsForIdentity', { IdentityId });
    const value = { accessKeyId: Credentials.AccessKeyId, secretAccessKey: Credentials.SecretKey, sessionToken: Credentials.SessionToken };
    credsCache = { value, expiresAt: Credentials.Expiration ? Number(Credentials.Expiration) * 1000 : Date.now() + 3_000_000 };
    return value;
  }
  const signer = new SignatureV4({ service: 'lambda', region, credentials: cognitoCreds, sha256: Sha256 });
  const ddbRaw = new DynamoDBClient({ region, credentials: fromCognitoIdentityPool({ identityPoolId: cognitoPoolId, clientConfig: { region } }) });
  const ddb = DynamoDBDocumentClient.from(ddbRaw, { marshallOptions: { removeUndefinedValues: true } });
  const card = (i) => ({ id: String(i.PK).replace('L#', ''), name: i.name, entityType: i.entityType, owners: i.owners });

  const search = {
    async searchListings(q, { limit = 5 } = {}) {
      const url = new URL(searchUrl);
      const body = JSON.stringify({ op: 'search', q, limit, offset: 0 });
      const signed = await signer.sign({ method: 'POST', protocol: url.protocol, hostname: url.hostname, path: url.pathname || '/', headers: { host: url.hostname, 'content-type': 'application/json' }, body });
      const resp = await fetch(searchUrl, { method: 'POST', headers: signed.headers, body });
      if (!resp.ok) throw new Error(`proxy HTTP ${resp.status}: ${await resp.text()}`);
      return (await resp.json()).results ?? [];
    },
  };
  const client = {
    async getRecentByType(entityType, limit = 5) {
      const resp = await ddb.send(new QueryCommand({ TableName: table, IndexName: 'GSI3-type', KeyConditionExpression: 'GSI3PK = :pk', ExpressionAttributeValues: { ':pk': `TYPE#${entityType}` }, ScanIndexForward: false, Limit: limit }));
      return (resp.Items || []).map(card);
    },
    async getListing(id) {
      const resp = await ddb.send(new GetCommand({ TableName: table, Key: { PK: `L#${id}`, SK: 'META' } }));
      return resp.Item ? card(resp.Item) : null;
    },
    async ownerChain(startId, maxDepth = 4) {
      const out = []; const seen = new Set([startId]); let node = await this.getListing(startId); let d = 0;
      while (node && d < maxDepth) {
        const cur = (node.owners || []).find((o) => o.valid_to == null);
        const nx = cur && cur.owner_id;
        if (!nx || seen.has(nx)) break;
        seen.add(nx); node = await this.getListing(nx); if (!node) break;
        out.push(node.name); d++;
      }
      return out;
    },
  };
  return { ddb: client, search };
}

export async function probeRecent(ddb, entityType = 'business') {
  try {
    const items = await ddb.getRecentByType(entityType, 5);
    return items.length > 0 ? { ok: true, evidence: `${items.length} ${entityType}` } : { ok: false, evidence: `0 ${entityType} in serving table (empty/wrong table?)` };
  } catch (e) { return { ok: false, evidence: `getRecentByType: ${e.message || e}` }; }
}
export async function probeSearch(search, q = 'Test') {
  try {
    const r = await search.searchListings(q, { limit: 5 });
    return r.length > 0 ? { ok: true, evidence: `${r.length} hits for "${q}"` } : { ok: false, evidence: `0 search hits for "${q}"` };
  } catch (e) { return { ok: false, evidence: `search: ${e.message || e}` }; }
}
export async function probeOwnerChain(ddb, search, hint = 'Tevo') {
  try {
    const hits = await search.searchListings(hint, { limit: 1 });
    if (!hits[0]) return { ok: false, evidence: `${hint} not found (catalog not loaded?)` };
    const chain = await ddb.ownerChain(hits[0].id);
    return chain.length > 0 ? { ok: true, evidence: `${hint} → ${chain.join(' → ')}` } : { ok: false, evidence: `${hint} owners not loaded` };
  } catch (e) { return { ok: false, evidence: `ownerChain: ${e.message || e}` }; }
}
