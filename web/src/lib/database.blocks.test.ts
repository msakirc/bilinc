import { describe, it, expect, vi, beforeEach } from "vitest";

// user_blocks DB layer (web parity with mobile). RLS pins blocker_id to auth.uid().

const insert = vi.fn();
const getSession = vi.fn();
let blockedRows: { blocked_id: string }[] = [];

vi.mock("./supabase/client", () => ({
  createClient: () => ({
    auth: { getSession },
    from: () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const builder: any = {
        insert,
        select: () => builder,
        delete: () => builder,
        eq: () => builder,
        then: (resolve: (v: unknown) => void) => resolve({ data: blockedRows, error: null }),
      };
      return builder;
    },
  }),
}));

const { DatabaseService } = await import("./database");

beforeEach(() => {
  insert.mockReset().mockResolvedValue({ error: null });
  getSession.mockReset().mockResolvedValue({ data: { session: { user: { id: "u1" } } } });
  blockedRows = [];
});

describe("DatabaseService block methods", () => {
  it("blockUser writes a user_blocks row pinned to the session blocker", async () => {
    await DatabaseService.blockUser("victim");
    expect(insert).toHaveBeenCalledWith({ blocker_id: "u1", blocked_id: "victim" });
  });

  it("getBlockedUserIds returns the blocked ids for the current user", async () => {
    blockedRows = [{ blocked_id: "a" }, { blocked_id: "b" }];
    expect(await DatabaseService.getBlockedUserIds()).toEqual(["a", "b"]);
  });

  it("getBlockedUserIds returns [] for a guest (no session)", async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    expect(await DatabaseService.getBlockedUserIds()).toEqual([]);
  });

  it("blockUser throws when the insert is rejected", async () => {
    insert.mockResolvedValue({ error: { code: "23505", message: "dup" } });
    await expect(DatabaseService.blockUser("x")).rejects.toMatchObject({ code: "23505" });
  });
});
