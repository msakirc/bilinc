import { describe, it, expect, vi, beforeEach } from "vitest";

// listing_suggestions DB layer: the "report a missing listing" insert (RLS pins
// suggested_by), the admin triage queue fetch, and the atomic decide_suggestion RPC.

const insert = vi.fn();
const rpc = vi.fn();
const getSession = vi.fn();
const tableRows: Record<string, unknown[]> = {};

vi.mock("./supabase/client", () => ({
  createClient: () => ({
    auth: { getSession },
    rpc,
    from: (name: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const builder: any = {
        insert,
        select: () => builder,
        order: () => builder,
        eq: () => builder,
        range: () => Promise.resolve({ data: tableRows[name] ?? [], error: null }),
      };
      return builder;
    },
  }),
}));

const { DatabaseService } = await import("./database");

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  rpc.mockReset().mockResolvedValue({ error: null });
  getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
  for (const k of Object.keys(tableRows)) delete tableRows[k];
});

describe("DatabaseService.submitListingSuggestion", () => {
  it("writes the mapped row with the session submitter", async () => {
    await DatabaseService.submitListingSuggestion({
      name: "  Acme Bakery  ",
      entityType: "business",
      cityCode: "34",
    });
    expect(insert).toHaveBeenCalledWith({
      suggested_by: "u1",
      name: "Acme Bakery",
      entity_type: "business",
      city_code: "34",
      category_hint: null,
      note: null,
    });
  });

  it("trims optional category + note and nulls a blank city", async () => {
    await DatabaseService.submitListingSuggestion({
      name: "Globex",
      entityType: "brand",
      cityCode: "",
      categoryHint: "  Electronics  ",
      note: "  https://globex.example  ",
    });
    expect(insert).toHaveBeenCalledWith(
      expect.objectContaining({ city_code: null, category_hint: "Electronics", note: "https://globex.example" }),
    );
  });

  it("throws when the insert is rejected by RLS", async () => {
    insert.mockResolvedValue({ error: { code: "42501", message: "denied" } });
    await expect(
      DatabaseService.submitListingSuggestion({ name: "X", entityType: "product" }),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("DatabaseService.getListingSuggestions", () => {
  it("returns the triage rows for the queue", async () => {
    tableRows.listing_suggestions = [
      { id: "s1", name: "Acme", entity_type: "business", status: "pending" },
    ];
    const rows = await DatabaseService.getListingSuggestions();
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe("s1");
  });
});

describe("DatabaseService.decideSuggestion", () => {
  it("calls decide_suggestion with id, action, and a null reason by default", async () => {
    await DatabaseService.decideSuggestion("s1", "approve");
    expect(rpc).toHaveBeenCalledWith("decide_suggestion", {
      p_suggestion: "s1",
      p_action: "approve",
      p_reason: null,
    });
  });

  it("forwards a trimmed reason on reject", async () => {
    await DatabaseService.decideSuggestion("s1", "reject", "  duplicate  ");
    expect(rpc).toHaveBeenCalledWith("decide_suggestion", {
      p_suggestion: "s1",
      p_action: "reject",
      p_reason: "duplicate",
    });
  });

  it("throws when the RPC errors", async () => {
    rpc.mockResolvedValue({ error: { code: "42501", message: "not authorized" } });
    await expect(DatabaseService.decideSuggestion("s1", "approve")).rejects.toMatchObject({ code: "42501" });
  });
});
