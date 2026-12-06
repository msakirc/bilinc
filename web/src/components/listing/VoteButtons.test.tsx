import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

const store = vi.hoisted(() => ({ state: { user: null as { id: string } | null } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({
  voteOnFact: vi.fn(),
  voteOnReview: vi.fn(),
  deleteFactVote: vi.fn(),
  deleteReviewVote: vi.fn(),
}));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { VoteButtons } = await import("./VoteButtons");

beforeEach(() => {
  push.mockReset();
  store.state.user = null;
  Object.values(db).forEach((m) => m.mockReset().mockResolvedValue(undefined));
});

describe("VoteButtons", () => {
  it("redirects a guest to /giris and casts no vote", () => {
    render(<VoteButtons itemId="f1" itemType="fact" />);
    fireEvent.click(screen.getByTestId("fact-vote-up-f1"));
    expect(push).toHaveBeenCalledWith("/giris");
    expect(db.voteOnFact).not.toHaveBeenCalled();
  });

  it("optimistically marks the up-vote and persists a 'helpful' fact vote", async () => {
    store.state.user = { id: "u1" };
    render(<VoteButtons itemId="f1" itemType="fact" helpfulCount={5} />);
    const up = screen.getByTestId("fact-vote-up-f1");
    fireEvent.click(up);
    expect(up).toHaveAttribute("aria-pressed", "true");
    expect(up).toHaveTextContent("6"); // 5 + own vote
    await waitFor(() => expect(db.voteOnFact).toHaveBeenCalledWith("f1", "helpful"));
  });

  it("toggles the vote off on a second press (delete path)", async () => {
    store.state.user = { id: "u1" };
    render(<VoteButtons itemId="f1" itemType="fact" helpfulCount={5} />);
    const up = screen.getByTestId("fact-vote-up-f1");
    fireEvent.click(up);
    await waitFor(() => expect(db.voteOnFact).toHaveBeenCalled());
    await waitFor(() => expect(up).not.toBeDisabled());
    fireEvent.click(up);
    await waitFor(() => expect(db.deleteFactVote).toHaveBeenCalledWith("f1"));
    expect(up).toHaveAttribute("aria-pressed", "false");
  });

  it("routes a review item to the review vote API", async () => {
    store.state.user = { id: "u1" };
    render(<VoteButtons itemId="r1" itemType="review" />);
    fireEvent.click(screen.getByTestId("review-vote-down-r1"));
    await waitFor(() => expect(db.voteOnReview).toHaveBeenCalledWith("r1", "not_helpful"));
  });

  it("reverts the optimistic vote when the write fails", async () => {
    store.state.user = { id: "u1" };
    db.voteOnFact.mockRejectedValue(new Error("network"));
    render(<VoteButtons itemId="f1" itemType="fact" helpfulCount={2} />);
    const up = screen.getByTestId("fact-vote-up-f1");
    fireEvent.click(up);
    expect(up).toHaveAttribute("aria-pressed", "true");
    await waitFor(() => expect(up).toHaveAttribute("aria-pressed", "false"));
  });
});
