import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";

// The page provider must share ONE block list across every consumer under it
// (block in a review hides the author's facts on the same page), and fetch the
// list once — while a consumer with no provider still works standalone.
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }) }));

const store = vi.hoisted(() => ({ state: { user: { id: "me" } as { id: string } | null } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({ getBlockedUserIds: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { BlockedUsersProvider, useBlockedUsers } = await import("./useBlockedUsers");

function Consumer({ id, label }: { id: string; label: string }) {
  const { blocked, block } = useBlockedUsers();
  return (
    <div>
      <span data-testid={`${label}-has`}>{blocked.has(id) ? "yes" : "no"}</span>
      <button data-testid={`${label}-block`} onClick={() => block(id)}>block</button>
    </div>
  );
}

beforeEach(() => {
  store.state.user = { id: "me" };
  db.getBlockedUserIds.mockReset().mockResolvedValue(["seeded"]);
});

describe("useBlockedUsers", () => {
  it("shares one block list across consumers under a provider; a block in one is visible in the other", async () => {
    render(
      <BlockedUsersProvider>
        <Consumer id="x" label="a" />
        <Consumer id="x" label="b" />
      </BlockedUsersProvider>,
    );
    // One provider-level fetch — NOT one per consumer.
    await waitFor(() => expect(db.getBlockedUserIds).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("a-has").textContent).toBe("no");

    fireEvent.click(screen.getByTestId("a-block"));
    expect(screen.getByTestId("a-has").textContent).toBe("yes");
    // Shared state: blocking via consumer A is immediately visible in consumer B.
    expect(screen.getByTestId("b-has").textContent).toBe("yes");
  });

  it("falls back to a standalone instance when no provider is mounted", async () => {
    render(<Consumer id="seeded" label="solo" />);
    await waitFor(() => expect(screen.getByTestId("solo-has").textContent).toBe("yes"));
    expect(db.getBlockedUserIds).toHaveBeenCalledTimes(1);
  });
});
