import { vi, test, expect, beforeEach } from "vitest";

// Unit coverage for DatabaseService.getModerationLog (added with the admin
// audit-log viewer). Mocks the supabase client chain and asserts the query
// shape + result handling. Mirrors database.adminclaims.test.ts.

const calls = {
  table: "",
  select: "",
  order: null as null | { col: string; opts: unknown },
  range: null as null | [number, number],
  result: { data: [] as unknown[] | null, error: null as unknown },
};

const chain = {
  select: vi.fn((s: string) => { calls.select = s; return chain; }),
  order: vi.fn((col: string, opts: unknown) => { calls.order = { col, opts }; return chain; }),
  range: vi.fn((a: number, b: number) => { calls.range = [a, b]; return Promise.resolve(calls.result); }),
};

vi.mock("@/lib/supabase/client", () => ({
  createClient: () => ({ from: (t: string) => { calls.table = t; return chain; } }),
}));

const { DatabaseService } = await import("@/lib/database");

beforeEach(() => {
  calls.table = "";
  calls.select = "";
  calls.order = null;
  calls.range = null;
  calls.result = { data: [], error: null };
});

test("getModerationLog queries the moderation_log table", async () => {
  await DatabaseService.getModerationLog();
  expect(calls.table).toBe("moderation_log");
});

test("getModerationLog joins the actor username via the actor_id fkey", async () => {
  await DatabaseService.getModerationLog();
  expect(calls.select).toMatch(/moderation_log_actor_id_fkey/);
  expect(calls.select).toMatch(/username/);
});

test("getModerationLog orders by created_at descending (newest first)", async () => {
  await DatabaseService.getModerationLog();
  expect(calls.order?.col).toBe("created_at");
  expect(calls.order?.opts).toEqual({ ascending: false });
});

test("getModerationLog maps limit/offset to a range window", async () => {
  await DatabaseService.getModerationLog(25, 50);
  expect(calls.range).toEqual([50, 74]); // offset .. offset+limit-1
});

test("getModerationLog returns the data array", async () => {
  calls.result = { data: [{ id: "1" }], error: null };
  const res = await DatabaseService.getModerationLog();
  expect(res).toEqual([{ id: "1" }]);
});

test("getModerationLog returns [] when data is null", async () => {
  calls.result = { data: null, error: null };
  const res = await DatabaseService.getModerationLog();
  expect(res).toEqual([]);
});

test("getModerationLog throws on a supabase error", async () => {
  calls.result = { data: null, error: { message: "boom" } };
  await expect(DatabaseService.getModerationLog()).rejects.toMatchObject({ message: "boom" });
});
