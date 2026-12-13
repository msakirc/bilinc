import { describe, it, expect, vi, beforeEach } from "vitest";

// content_reports DB layer: report insert (RLS pins reporter), the admin triage
// queue with inline content previews, and the atomic decide_report RPC.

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
        in: () => Promise.resolve({ data: tableRows[name] ?? [], error: null }),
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

describe("DatabaseService.reportContent", () => {
  it("writes the mapped content_reports row with the session reporter", async () => {
    await DatabaseService.reportContent({ contentType: "fact", contentId: "f1", reason: "spam" });
    expect(insert).toHaveBeenCalledWith({
      reporter_id: "u1",
      content_type: "fact",
      content_id: "f1",
      reason: "spam",
      note: null,
    });
  });

  it("trims an optional note and keeps it", async () => {
    await DatabaseService.reportContent({
      contentType: "review",
      contentId: "r1",
      reason: "other",
      note: "  bad  ",
    });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ note: "bad" }));
  });

  it("throws when the insert is rejected by RLS", async () => {
    insert.mockResolvedValue({ error: { code: "42501", message: "denied" } });
    await expect(
      DatabaseService.reportContent({ contentType: "review", contentId: "r1", reason: "spam" }),
    ).rejects.toMatchObject({ code: "42501" });
  });
});

describe("DatabaseService.getContentReports", () => {
  it("attaches an inline preview from the referenced review/fact", async () => {
    tableRows.content_reports = [
      { id: "rep1", content_type: "review", content_id: "rv1", reason: "spam", status: "pending" },
      { id: "rep2", content_type: "fact", content_id: "ft1", reason: "false_info", status: "pending" },
    ];
    tableRows.reviews = [{ id: "rv1", content: "the review body" }];
    tableRows.facts = [{ id: "ft1", statement: "the fact statement" }];

    const rows = await DatabaseService.getContentReports();
    expect(rows.find((r) => r.id === "rep1")?.preview).toBe("the review body");
    expect(rows.find((r) => r.id === "rep2")?.preview).toBe("the fact statement");
  });

  it("returns rows even when the target content is missing (null preview)", async () => {
    tableRows.content_reports = [
      { id: "rep1", content_type: "review", content_id: "gone", reason: "spam", status: "pending" },
    ];
    const rows = await DatabaseService.getContentReports();
    expect(rows[0].preview).toBeNull();
  });
});

describe("DatabaseService.decideReport", () => {
  it("calls the atomic decide_report RPC with the report id and action", async () => {
    await DatabaseService.decideReport("rep1", "hide");
    expect(rpc).toHaveBeenCalledWith("decide_report", { p_report: "rep1", p_action: "hide" });
  });

  it("throws when the RPC errors", async () => {
    rpc.mockResolvedValue({ error: { code: "42501", message: "not authorized" } });
    await expect(DatabaseService.decideReport("rep1", "dismiss")).rejects.toMatchObject({ code: "42501" });
  });
});
