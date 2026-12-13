// collectAncestors takes a REQUIRED injected `getById`, so this is a pure unit
// test. Importing from '../ancestors' (not '../dynamodb') keeps the AWS SigV4
// signer / Cognito client from being constructed; CatalogListing is a type-only
// import (erased at compile) so it doesn't drag in the SDK either.
import { collectAncestors } from '../ancestors';
import type { CatalogListing } from '../dynamodb';

const L = (over: Partial<CatalogListing>): CatalogListing =>
  ({
    id: 'x', name: 'x', slug: 'x', entityType: 'brand', status: 'active',
    rating: 0, totalReviews: 0, createdAt: '', ...over,
  } as CatalogListing);

const store = (map: Record<string, CatalogListing>) =>
  async (id: string) => map[id] ?? null;

const CHAIN = () =>
  store({
    tevo: L({ id: 'tevo', name: 'Tevo', entityType: 'brand', orgKind: 'brand',
      owners: [{ owner_id: 'demirce', valid_to: null }] }),
    demirce: L({ id: 'demirce', name: 'Demirçe', entityType: 'brand', orgKind: 'company',
      owners: [{ owner_id: 'guc', valid_to: null }] }),
    guc: L({ id: 'guc', name: 'Güç Holding', entityType: 'brand', orgKind: 'holding',
      owners: [] }),
  });

test('product walks parentId then the owners chain, nearest-first, tier-labeled', async () => {
  const product = L({ id: 'p1', name: 'Tevo Buzdolabı', entityType: 'product', parentId: 'tevo' });
  const anc = await collectAncestors(product, CHAIN());
  expect(anc.map((a) => [a.listingId, a.name, a.orgKind])).toEqual([
    ['tevo', 'Tevo', 'brand'],
    ['demirce', 'Demirçe', 'company'],
    ['guc', 'Güç Holding', 'holding'],
  ]);
});

test('dealer walks brandId then owners', async () => {
  const dealer = L({ id: 'd1', name: 'Servis Kadıköy', entityType: 'business', brandId: 'tevo' });
  const anc = await collectAncestors(dealer, CHAIN());
  expect(anc.map((a) => a.orgKind)).toEqual(['brand', 'company', 'holding']);
});

test('brand start walks its owners chain directly', async () => {
  const brand = L({ id: 'tevo', name: 'Tevo', entityType: 'brand', orgKind: 'brand',
    owners: [{ owner_id: 'demirce', valid_to: null }] });
  const anc = await collectAncestors(brand, CHAIN());
  expect(anc.map((a) => a.listingId)).toEqual(['demirce', 'guc']);
});

test('depth cap stops at maxDepth', async () => {
  const s = store({
    b: L({ id: 'b', name: 'B', owners: [{ owner_id: 'c', valid_to: null }] }),
    c: L({ id: 'c', name: 'C', owners: [{ owner_id: 'd', valid_to: null }] }),
    d: L({ id: 'd', name: 'D', owners: [{ owner_id: 'e', valid_to: null }] }),
    e: L({ id: 'e', name: 'E', owners: [] }),
  });
  const start = L({ id: 'a', name: 'A', entityType: 'brand', owners: [{ owner_id: 'b', valid_to: null }] });
  const anc = await collectAncestors(start, s, 2);
  expect(anc.map((a) => a.listingId)).toEqual(['b', 'c']); // capped at 2
});

test('cycle guard survives a 3-node cycle a->b->c->a', async () => {
  const s = store({
    a: L({ id: 'a', name: 'A', owners: [{ owner_id: 'b', valid_to: null }] }),
    b: L({ id: 'b', name: 'B', owners: [{ owner_id: 'c', valid_to: null }] }),
    c: L({ id: 'c', name: 'C', owners: [{ owner_id: 'a', valid_to: null }] }),
  });
  const start = L({ id: 'a', name: 'A', entityType: 'brand', owners: [{ owner_id: 'b', valid_to: null }] });
  const anc = await collectAncestors(start, s, 4);
  // a is self (visited) -> b -> c -> a is blocked; terminates, no infinite loop
  expect(anc.map((a) => a.listingId)).toEqual(['b', 'c']);
});

test('current owner = valid_to==null, ignores an ended ownership', async () => {
  const s = store({
    newco: L({ id: 'newco', name: 'NewCo', orgKind: 'company', owners: [] }),
    oldco: L({ id: 'oldco', name: 'OldCo', orgKind: 'company', owners: [] }),
  });
  const brand = L({ id: 'br', name: 'Br', entityType: 'brand', owners: [
    { owner_id: 'oldco', valid_to: '2020-01-01' },
    { owner_id: 'newco', valid_to: null },
  ] });
  const anc = await collectAncestors(brand, s);
  expect(anc.map((a) => a.listingId)).toEqual(['newco']);
});

test('all owners ended (every valid_to set) => no current owner => []', async () => {
  const brand = L({ id: 'br', entityType: 'brand', owners: [
    { owner_id: 'oldco', valid_to: '2019-01-01' },
    { owner_id: 'olderco', valid_to: '2015-01-01' },
  ] });
  expect(await collectAncestors(brand, store({}))).toEqual([]);
});

test('unknown parent (empty owners) => no ancestors, renders like today', async () => {
  const brand = L({ id: 'x', entityType: 'brand', owners: [] });
  expect(await collectAncestors(brand, store({}))).toEqual([]);
});

test('missing ancestor node stops the walk cleanly', async () => {
  const brand = L({ id: 'x', entityType: 'brand', owners: [{ owner_id: 'gone', valid_to: null }] });
  expect(await collectAncestors(brand, store({}))).toEqual([]);
});

test('plain business (no brandId, no owners) => no cascade', async () => {
  const biz = L({ id: 'cafe', entityType: 'business' });
  expect(await collectAncestors(biz, store({}))).toEqual([]);
});
