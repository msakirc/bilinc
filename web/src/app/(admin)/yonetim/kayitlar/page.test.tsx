import { test, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("@/lib/database", () => ({
  DatabaseService: { getModerationLog: vi.fn() },
}));

import { DatabaseService } from "@/lib/database";
import AdminAuditLogPage from "@/app/(admin)/yonetim/kayitlar/page";

const getLog = DatabaseService.getModerationLog as ReturnType<typeof vi.fn>;

beforeEach(() => {
  getLog.mockReset();
});

test("renders a log row with actor and old → new values", async () => {
  getLog.mockResolvedValue([
    {
      id: "a1",
      entity_type: "review",
      entity_id: "r1",
      field: "status",
      old_value: "active",
      new_value: "hidden",
      actor_id: "ad1",
      created_at: "2026-06-20T10:00:00Z",
      actor: { username: "mod1" },
    },
  ]);

  render(<AdminAuditLogPage />);

  expect(await screen.findByTestId("admin-audit-row-a1")).toBeInTheDocument();
  expect(screen.getByText("mod1")).toBeInTheDocument();
  expect(screen.getByText("active")).toBeInTheDocument();
  expect(screen.getByText("hidden")).toBeInTheDocument();
});

test("shows the empty state when there are no entries", async () => {
  getLog.mockResolvedValue([]);
  render(<AdminAuditLogPage />);
  expect(await screen.findByTestId("admin-audit-empty")).toBeInTheDocument();
});

test("renders a dash for a null actor (system / deleted user)", async () => {
  getLog.mockResolvedValue([
    {
      id: "a2",
      entity_type: "listing",
      entity_id: "l1",
      field: "status",
      old_value: "pending",
      new_value: "active",
      actor_id: null,
      created_at: "2026-06-20T10:00:00Z",
      actor: null,
    },
  ]);
  render(<AdminAuditLogPage />);
  const row = await screen.findByTestId("admin-audit-row-a2");
  expect(row).toHaveTextContent("-");
});
