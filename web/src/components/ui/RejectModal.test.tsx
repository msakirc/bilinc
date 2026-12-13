import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { RejectModal } from "./RejectModal";

const base = {
  title: "Reddet",
  reason: "",
  onReasonChange: () => {},
  onCancel: () => {},
  onConfirm: () => {},
  testidPrefix: "rej",
};

describe("RejectModal", () => {
  it("is a labelled modal dialog showing the title", () => {
    render(<RejectModal {...base} />);
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("Reddet")).toBeInTheDocument();
  });

  it("relays reason edits to onReasonChange", () => {
    const onReasonChange = vi.fn();
    render(<RejectModal {...base} onReasonChange={onReasonChange} />);
    fireEvent.change(screen.getByTestId("rej-reason"), { target: { value: "spam içerik" } });
    expect(onReasonChange).toHaveBeenCalledWith("spam içerik");
  });

  it("wires the cancel and confirm buttons", () => {
    const onCancel = vi.fn();
    const onConfirm = vi.fn();
    render(<RejectModal {...base} reason="x" onCancel={onCancel} onConfirm={onConfirm} />);
    fireEvent.click(screen.getByTestId("rej-cancel"));
    fireEvent.click(screen.getByTestId("rej-confirm"));
    expect(onCancel).toHaveBeenCalled();
    expect(onConfirm).toHaveBeenCalled();
  });

  it("disables confirm while submitting", () => {
    render(<RejectModal {...base} reason="x" submitting />);
    expect(screen.getByTestId("rej-confirm")).toBeDisabled();
  });

  it("uses a custom confirm label when provided", () => {
    render(<RejectModal {...base} confirmLabel="Sil" />);
    expect(screen.getByTestId("rej-confirm")).toHaveTextContent("Sil");
  });
});
