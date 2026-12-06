import { describe, expect, it } from "vitest";
import { createDemoSupabaseClient, DEMO_WRITE_MESSAGE } from "./fakeSupabase";
import { demoDdb, demoSearchProxy } from "./fakeCatalog";
import { demoCatalogItems, demoTables, demoId } from "./dataset";
import { collectAncestors } from "@/lib/catalog/ancestors";
import type { CatalogListing } from "@/lib/catalog/dynamodb";

const sb = createDemoSupabaseClient();
const idOf = (name: string) => demoTables.listings.find((l) => l.name === name)!.id as string;

describe("demo dataset", () => {
  it("references only existing listings and users", () => {
    const listingIds = new Set(demoTables.listings.map((l) => l.id));
    const userIds = new Set(demoTables.users.map((u) => u.id));
    for (const r of [...demoTables.reviews, ...demoTables.facts]) {
      expect(listingIds.has(r.listing_id)).toBe(true);
      expect(userIds.has(r.user_id)).toBe(true);
    }
  });

  it("contains no real brand or chain names", () => {
    // Fictional tables only — categories/cities/districts are public reference
    // data where district names like "Pınarbaşı" legitimately appear.
    const fictional = Object.fromEntries(
      Object.entries(demoTables).filter(([t]) => !["categories", "cities", "districts"].includes(t)),
    );
    const blob = JSON.stringify({ t: fictional, c: demoCatalogItems }).toLowerCase();
    const real = [
      "arçelik", "arcelik", "beko", "vestel", "koç holding", "ülker", "migros", "bim", "a101", "şok market",
      "starbucks", "coca", "pınar", "sütaş", "eti", "turkcell", "vodafone", "teknosa", "zorlu", "sabancı",
      "trendyol", "hepsiburada", "getir", "mcdonald", "burger king", "simit sarayı", "kahve dünyası",
    ];
    for (const name of real) {
      const word = new RegExp("(?<![\\p{L}\\p{N}])" + name + "(?![\\p{L}\\p{N}])", "u");
      expect(word.test(blob), name).toBe(false);
    }
  });

  it("produces deterministic uuid-shaped ids", () => {
    expect(demoId("x")).toBe(demoId("x"));
    expect(demoId("x")).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-8[0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("fake supabase", () => {
  it("filters, orders, limits and resolves fk embeds like PostgREST", async () => {
    const id = idOf("Mavi Yunus Balık Evi");
    const { data, error } = await sb
      .from("facts")
      .select("*, user:users!facts_user_id_fkey(username), fact_sources(source, source_url), owner_response:fact_responses!fact_responses_fact_id_fkey(content)")
      .eq("listing_id", id)
      .eq("is_flagged", false)
      .in("verification_status", ["verified", "disputed"])
      .order("created_at", { ascending: false })
      .limit(5);
    expect(error).toBeNull();
    const rows = data as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(1);
    expect((rows[0].user as { username: string }).username).toBe("titiz_zeynep");
    expect(rows[0].fact_sources).toEqual([]);
    expect((rows[0].owner_response as { content: string }).content).toMatch(/teşhir dolabı/);
  });

  it("hides non-public fact statuses when filtered", async () => {
    const { data } = await sb.from("facts").select("id").in("verification_status", ["verified", "disputed"]);
    const all = demoTables.facts.filter((f) => ["verified", "disputed"].includes(f.verification_status as string));
    expect((data as unknown[]).length).toBe(all.length);
  });

  it("supports count head, single() errors and reverse count embeds", async () => {
    const head = await sb.from("reviews").select("id", { count: "exact", head: true });
    expect(head.count).toBe(demoTables.reviews.length);
    expect(head.data).toBeNull();
    const none = await sb.from("users").select("id").eq("username", "yok").single();
    expect(none.error?.code).toBe("PGRST116");
    const one = await sb.from("users").select("id, username").eq("username", "gezgin_mert").single();
    expect((one.data as { username: string }).username).toBe("gezgin_mert");
    const withCount = await sb.from("facts").select("*, fact_checks(count)").eq("listing_id", idOf("Demirçe A.Ş.")).single();
    expect((withCount.data as { fact_checks: Array<{ count: number }> }).fact_checks[0].count).toBe(10);
  });

  it("refuses every write and sign-in", async () => {
    const ins = await sb.from("reviews").insert().select().single();
    expect(ins.error?.message).toBe(DEMO_WRITE_MESSAGE);
    const login = await sb.auth.signInWithPassword();
    expect(login.error?.message).toBe(DEMO_WRITE_MESSAGE);
    expect((await sb.auth.getUser()).data.user).toBeNull();
  });

  it("serves the public read RPCs", async () => {
    const id = idOf("Hayal Köftecisi");
    const { data } = await sb.rpc("get_listing_stats", { p_listing_id: id });
    const s = (data as Array<Record<string, number>>)[0];
    expect(s.total_reviews).toBe(3);
    expect(s.rating_5 + s.rating_4 + s.rating_2).toBe(3);
    const trending = (await sb.rpc("get_trending_listings", { p_limit: 3 })).data as unknown[];
    expect(trending).toHaveLength(3);
    const unknown = await sb.rpc("decide_report", {});
    expect(unknown.error?.message).toBe(DEMO_WRITE_MESSAGE);
  });
});

describe("fake catalog", () => {
  const get = async (id: string) => {
    const r = (await demoDdb.send({ input: { Key: { PK: `L#${id}`, SK: "META" } } })) as { Item?: Record<string, unknown> };
    if (!r.Item) return null;
    return { ...r.Item, id, parentId: (r.Item.parentId as string | undefined)?.replace("L#", ""), brandId: (r.Item.brandId as string | undefined)?.replace("L#", "") } as unknown as CatalogListing;
  };

  it("walks product → brand → company → holding", async () => {
    const product = await get(idOf("Tevo Çamaşır Makinesi TÇ-8"));
    const chain = await collectAncestors(product!, get);
    expect(chain.map((a) => [a.name, a.orgKind])).toEqual([
      ["Tevo", "brand"],
      ["Demirçe A.Ş.", "company"],
      ["Güç Holding", "holding"],
    ]);
  });

  it("answers GSI queries (newest-first type index, parent roster, count)", async () => {
    const recent = (await demoDdb.send({ input: { IndexName: "GSI3-type", ExpressionAttributeValues: { ":pk": "TYPE#business" }, ScanIndexForward: false, Limit: 3 } })) as { Items: Array<Record<string, unknown>> };
    expect(recent.Items[0].name).toBe("Fincanzade Beşiktaş");
    const roster = (await demoDdb.send({ input: { IndexName: "GSI4-parent", ExpressionAttributeValues: { ":pk": `PARENT#L#${idOf("Demirçe A.Ş.")}` } } })) as { Items: Array<Record<string, unknown>> };
    expect(roster.Items.map((i) => i.name).sort()).toEqual(["Tevo", "Yankı"]);
    const count = (await demoDdb.send({ input: { IndexName: "GSI4-parent", Select: "COUNT", ExpressionAttributeValues: { ":pk": `PARENT#L#${idOf("Sepetçi")}` } } })) as { Count: number };
    expect(count.Count).toBe(2);
  });

  it("search folds Turkish characters and filters by city; nearby sorts by distance", () => {
    const hits = demoSearchProxy({ op: "search", q: "sutkoy" }) as Array<{ name: string }>;
    expect(hits.map((h) => h.name)).toContain("Sütköy Ayran 1 L");
    const izmir = demoSearchProxy({ op: "search", q: "", cityCode: "35" }) as Array<{ cityCode: string }>;
    expect(izmir.length).toBeGreaterThan(0);
    expect(izmir.every((r) => r.cityCode === "35")).toBe(true);
    const near = demoSearchProxy({ op: "nearby", lat: 40.99, lng: 29.03, radiusKm: 3 }) as Array<{ name: string; distanceKm: number }>;
    expect(near[0].name).toBe("Yeltek Yetkili Servis Kadıköy");
    expect(near.every((r, i) => i === 0 || r.distanceKm >= near[i - 1].distanceKm)).toBe(true);
  });
});
