import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { User } from "@/lib/types";

vi.mock("next/navigation", () => ({ usePathname: () => "/yonetim" }));

const db = vi.hoisted(() => ({ getOpenReportCount: vi.fn(), getOpenSuggestionCount: vi.fn(), getPendingListingPhotoCount: vi.fn(), getPendingReviewPhotoCount: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

const { AdminSidebar } = await import("./AdminSidebar");

const user = { username: "admin", display_name: "Admin", user_type: "admin" } as User;

beforeEach(() => {
  db.getOpenReportCount.mockReset();
  db.getOpenSuggestionCount.mockReset();
  db.getPendingListingPhotoCount.mockReset();
  db.getPendingReviewPhotoCount.mockReset();
  db.getOpenSuggestionCount.mockResolvedValue(0);
  db.getPendingListingPhotoCount.mockResolvedValue(0);
  db.getPendingReviewPhotoCount.mockResolvedValue(0);
});

describe("AdminSidebar reports badge", () => {
  it("shows the pending-report count on the Reports nav item", async () => {
    db.getOpenReportCount.mockResolvedValue(5);
    render(<AdminSidebar user={user} />);
    const badges = await screen.findAllByTestId("admin-reports-badge");
    expect(badges[0]).toHaveTextContent("5");
  });

  it("renders no badge when there are no open reports", async () => {
    db.getOpenReportCount.mockResolvedValue(0);
    render(<AdminSidebar user={user} />);
    await waitFor(() => expect(db.getOpenReportCount).toHaveBeenCalled());
    expect(screen.queryByTestId("admin-reports-badge")).not.toBeInTheDocument();
  });
});
