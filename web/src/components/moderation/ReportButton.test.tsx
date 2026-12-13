import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// Web parity for mobile's ContentReportControl: lets a logged-in user flag a
// review/fact for moderation. Required by the 5651 "uyar-kaldır" promise the
// Terms already make (web/src/lib/legal.ts) — the channel must actually exist.

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace: vi.fn() }) }));

const store = vi.hoisted(() => ({ state: { user: null as { id: string } | null } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({ reportContent: vi.fn(), blockUser: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { ReportButton } = await import("./ReportButton");

beforeEach(() => {
  push.mockReset();
  store.state.user = null;
  db.reportContent.mockReset().mockResolvedValue(undefined);
  db.blockUser.mockReset().mockResolvedValue(undefined);
});

describe("ReportButton", () => {
  it("routes a guest to /giris instead of opening the reason picker", () => {
    render(<ReportButton contentType="review" contentId="r1" />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    expect(push).toHaveBeenCalledWith("/giris");
    expect(screen.queryByTestId("report-reason-spam")).not.toBeInTheDocument();
  });

  it("renders nothing for the viewer's own content", () => {
    store.state.user = { id: "u1" };
    render(<ReportButton contentType="review" contentId="r1" authorId="u1" />);
    expect(screen.queryByTestId("report-trigger-review-r1")).not.toBeInTheDocument();
  });

  it("submits the chosen reason and confirms receipt", async () => {
    store.state.user = { id: "u1" };
    render(<ReportButton contentType="fact" contentId="f9" authorId="u2" />);
    fireEvent.click(screen.getByTestId("report-trigger-fact-f9"));
    fireEvent.click(screen.getByTestId("report-reason-false_info"));
    await waitFor(() =>
      expect(db.reportContent).toHaveBeenCalledWith({
        contentType: "fact",
        contentId: "f9",
        reason: "false_info",
      }),
    );
    expect(await screen.findByTestId("report-result")).toHaveTextContent(
      "common:moderation.reportedMessage",
    );
  });

  it("tells the user when they have already reported this content (23505)", async () => {
    store.state.user = { id: "u1" };
    db.reportContent.mockRejectedValue({ code: "23505" });
    render(<ReportButton contentType="review" contentId="r1" authorId="u2" />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    fireEvent.click(screen.getByTestId("report-reason-spam"));
    expect(await screen.findByTestId("report-result")).toHaveTextContent(
      "common:moderation.alreadyReported",
    );
  });

  it("surfaces a generic error when the write fails for another reason", async () => {
    store.state.user = { id: "u1" };
    db.reportContent.mockRejectedValue(new Error("network"));
    render(<ReportButton contentType="review" contentId="r1" authorId="u2" />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    fireEvent.click(screen.getByTestId("report-reason-other"));
    expect(await screen.findByTestId("report-result")).toHaveTextContent(
      "common:moderation.reportErrorMessage",
    );
  });

  it("opens a modal and closes it on backdrop click", () => {
    store.state.user = { id: "u1" };
    render(<ReportButton contentType="review" contentId="r1" authorId="u2" />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    expect(screen.getByTestId("report-modal")).toBeInTheDocument();
    fireEvent.click(screen.getByTestId("report-backdrop"));
    expect(screen.queryByTestId("report-modal")).not.toBeInTheDocument();
  });

  it("forwards the optional detail as the report note", async () => {
    store.state.user = { id: "u1" };
    render(<ReportButton contentType="review" contentId="r1" authorId="u2" />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    fireEvent.change(screen.getByTestId("report-detail"), { target: { value: "see paragraph 2" } });
    fireEvent.click(screen.getByTestId("report-reason-harassment"));
    await waitFor(() =>
      expect(db.reportContent).toHaveBeenCalledWith({
        contentType: "review",
        contentId: "r1",
        reason: "harassment",
        note: "see paragraph 2",
      }),
    );
  });

  it("blocks the author after a confirm step", async () => {
    store.state.user = { id: "u1" };
    const onBlocked = vi.fn();
    render(<ReportButton contentType="review" contentId="r1" authorId="u2" authorName="mallory" onBlocked={onBlocked} />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    fireEvent.click(screen.getByTestId("report-block"));
    fireEvent.click(screen.getByTestId("report-block-confirm"));
    await waitFor(() => expect(db.blockUser).toHaveBeenCalledWith("u2"));
    expect(onBlocked).toHaveBeenCalledWith("u2");
  });

  it("offers no block action when the author is unknown", () => {
    store.state.user = { id: "u1" };
    render(<ReportButton contentType="review" contentId="r1" />);
    fireEvent.click(screen.getByTestId("report-trigger-review-r1"));
    expect(screen.queryByTestId("report-block")).not.toBeInTheDocument();
  });

  it("offers no block action on surfaces that can't filter (no onBlocked)", () => {
    store.state.user = { id: "u1" };
    render(<ReportButton contentType="fact" contentId="f1" authorId="u2" authorName="x" />);
    fireEvent.click(screen.getByTestId("report-trigger-fact-f1"));
    // Report still works, but block is suppressed without an onBlocked handler.
    expect(screen.getByTestId("report-reason-spam")).toBeInTheDocument();
    expect(screen.queryByTestId("report-block")).not.toBeInTheDocument();
  });
});
