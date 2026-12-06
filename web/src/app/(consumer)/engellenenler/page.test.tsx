import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

// The manage-blocked-users screen lists who you've blocked and lets you unblock;
// unblocking removes the row and calls the DB layer.
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace }) }));

const store = vi.hoisted(() => ({
  state: {
    user: { id: "me" } as { id: string } | null,
    initialized: true,
    initialize: vi.fn(),
  },
}));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({ getBlockedUsers: vi.fn(), unblockUser: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { default: BlockedUsersPage } = await import("./page");

beforeEach(() => {
  store.state.user = { id: "me" };
  store.state.initialized = true;
  replace.mockReset();
  db.getBlockedUsers.mockReset().mockResolvedValue([
    { id: "u1", username: "alice", display_name: null },
    { id: "u2", username: "bob", display_name: "Bob B" },
  ]);
  db.unblockUser.mockReset().mockResolvedValue(undefined);
});

describe("BlockedUsersPage", () => {
  it("lists blocked users and unblocking removes the row", async () => {
    render(<BlockedUsersPage />);
    await waitFor(() => expect(screen.getByTestId("blocked-user-u1")).toBeInTheDocument());
    expect(screen.getByText("alice")).toBeInTheDocument();
    expect(screen.getByText("Bob B")).toBeInTheDocument(); // display_name preferred

    fireEvent.click(screen.getByTestId("unblock-u1"));
    await waitFor(() => expect(db.unblockUser).toHaveBeenCalledWith("u1"));
    await waitFor(() => expect(screen.queryByTestId("blocked-user-u1")).not.toBeInTheDocument());
    expect(screen.getByTestId("blocked-user-u2")).toBeInTheDocument();
  });

  it("redirects to login when no user is signed in", async () => {
    store.state.user = null;
    render(<BlockedUsersPage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/giris"));
  });
});
