// In-memory stand-ins for the AWS catalog layer in demo mode:
//   - demoDdb.send(): answers the GetCommand / QueryCommand / BatchGetCommand
//     shapes that lib/catalog/dynamodb.ts issues, from the fictional serving items.
//   - demoSearchProxy(): answers the search-proxy ops (search / suggest / nearby).
// Commands are dispatched on their `input` shape (not class name) so this keeps
// working after server-bundle minification.

import { demoCatalogItems, trFold, type Row } from "./dataset";
import citiesJson from "./cities.json";

type Input = Record<string, unknown>;
const byPk = new Map(demoCatalogItems.map((i) => [i.PK as string, i]));

const GSI: Record<string, { pk: string; sk: string }> = {
  "GSI1-category": { pk: "GSI1PK", sk: "GSI1SK" },
  "GSI2-city": { pk: "GSI2PK", sk: "GSI2SK" },
  "GSI3-type": { pk: "GSI3PK", sk: "GSI3SK" },
  "GSI4-parent": { pk: "GSI4PK", sk: "GSI3SK" },
};

function query(input: Input) {
  const idx = GSI[String(input.IndexName)];
  const vals = (input.ExpressionAttributeValues ?? {}) as Record<string, string>;
  if (!idx) return { Items: [], Count: 0 };
  let items = demoCatalogItems.filter((i) => i[idx.pk] === vals[":pk"]);
  if (vals[":prefix"]) items = items.filter((i) => String(i[idx.sk] ?? "").startsWith(vals[":prefix"]));
  items = [...items].sort((a, b) => String(a[idx.sk] ?? "").localeCompare(String(b[idx.sk] ?? "")));
  if (input.ScanIndexForward === false) items.reverse();
  if (input.Select === "COUNT") return { Count: items.length };
  const limit = typeof input.Limit === "number" ? input.Limit : items.length;
  return { Items: items.slice(0, limit), Count: Math.min(limit, items.length) };
}

export const demoDdb = {
  async send(command: { input: Input }) {
    const input = command.input ?? {};
    if (input.RequestItems) {
      const reqs = input.RequestItems as Record<string, { Keys: Array<{ PK: string }> }>;
      const Responses: Record<string, Row[]> = {};
      for (const [table, { Keys }] of Object.entries(reqs)) {
        Responses[table] = Keys.map((k) => byPk.get(k.PK)).filter((x): x is Row => !!x);
      }
      return { Responses, UnprocessedKeys: {} };
    }
    if (input.Key) {
      const key = input.Key as { PK: string };
      return { Item: byPk.get(key.PK) };
    }
    return query(input);
  },
};

// ── search proxy ───────────────────────────────────────────────────────
const cityNames = new Map((citiesJson as Row[]).map((c) => [c.code as string, c.name as string]));

function toResult(i: Row) {
  const cat = (i.categories as Array<{ slug: string }> | undefined)?.[0]?.slug;
  return {
    id: String(i.PK).replace("L#", ""),
    name: i.name as string,
    entityType: i.entityType as string,
    cityCode: i.cityCode as string | undefined,
    categorySlug: cat,
    rating: Number(i.rating ?? 0),
    totalReviews: Number(i.totalReviews ?? 0),
    latitude: i.latitude as number | undefined,
    longitude: i.longitude as number | undefined,
  };
}

function haystack(i: Row): string {
  const cat = (i.categories as Array<{ slug: string }> | undefined)?.map((c) => c.slug.replace(/-/g, " ")).join(" ") ?? "";
  return trFold(`${i.name} ${cat} ${i.district ?? ""} ${cityNames.get(i.cityCode as string) ?? ""}`);
}

function matches(i: Row, q: string): boolean {
  const toks = trFold(q).split(/\s+/).filter(Boolean);
  const h = haystack(i);
  return toks.every((t) => h.includes(t));
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const a = Math.sin(r(lat2 - lat1) / 2) ** 2 + Math.cos(r(lat1)) * Math.cos(r(lat2)) * Math.sin(r(lon2 - lon1) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

export function demoSearchProxy(p: Record<string, unknown>): unknown[] {
  const limit = Math.max(1, Math.min(Number(p.limit ?? 20), 50));
  const offset = Math.max(0, Number(p.offset ?? 0));
  const filt = (i: Row) =>
    (!p.cityCode || i.cityCode === p.cityCode) &&
    (!p.entityType || i.entityType === p.entityType) &&
    (!p.categorySlug || (i.categories as Array<{ slug: string }> | undefined)?.some((c) => c.slug === p.categorySlug));
  const byRating = (a: Row, b: Row) =>
    Number(b.rating ?? 0) - Number(a.rating ?? 0) || Number(b.totalReviews ?? 0) - Number(a.totalReviews ?? 0);

  if (p.op === "suggest") {
    const q = String(p.q ?? "");
    if (!q.trim()) return [];
    return demoCatalogItems
      .filter((i) => matches(i, q))
      .sort(byRating)
      .slice(0, limit)
      .map((i) => {
        const r = toResult(i);
        return { id: r.id, name: r.name, entityType: r.entityType, categorySlug: r.categorySlug };
      });
  }
  if (p.op === "nearby") {
    const lat = Number(p.lat);
    const lng = Number(p.lng);
    const radius = Number(p.radiusKm ?? 5);
    return demoCatalogItems
      .filter((i) => typeof i.latitude === "number" && filt(i))
      .map((i) => ({ ...toResult(i), distanceKm: haversineKm(lat, lng, i.latitude as number, i.longitude as number) }))
      .filter((r) => r.distanceKm <= radius)
      .sort((a, b) => a.distanceKm - b.distanceKm)
      .slice(0, limit);
  }
  const q = String(p.q ?? "");
  return demoCatalogItems
    .filter((i) => filt(i) && (!q.trim() || matches(i, q)))
    .sort(byRating)
    .slice(offset, offset + limit)
    .map(toResult);
}
