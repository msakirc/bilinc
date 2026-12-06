import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Pagination } from "./Pagination";

// react-i18next is stubbed in setup-dom: t(key) -> key, so the prev/next
// controls render with names "pagination.previous" / "pagination.next".
const PREV = "pagination.previous";
const NEXT = "pagination.next";

describe("Pagination", () => {
  it("renders nothing for a single page", () => {
    const { container } = render(<Pagination currentPage={1} totalPages={1} onPageChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists every page with no ellipsis at or below 7 pages", () => {
    render(<Pagination currentPage={1} totalPages={5} onPageChange={() => {}} />);
    for (let p = 1; p <= 5; p++) {
      expect(screen.getByRole("button", { name: String(p) })).toBeInTheDocument();
    }
    expect(screen.queryByText("...")).toBeNull();
  });

  it("collapses the middle with ellipses beyond 7 pages", () => {
    render(<Pagination currentPage={5} totalPages={10} onPageChange={() => {}} />);
    expect(screen.getByRole("button", { name: "1" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "10" })).toBeInTheDocument();
    // window around the current page
    expect(screen.getByRole("button", { name: "5" })).toBeInTheDocument();
    expect(screen.getAllByText("...").length).toBeGreaterThanOrEqual(1);
    // a far page is hidden behind the ellipsis
    expect(screen.queryByRole("button", { name: "3" })).toBeNull();
  });

  it("fires onPageChange with the clicked page number", () => {
    const onPageChange = vi.fn();
    render(<Pagination currentPage={1} totalPages={5} onPageChange={onPageChange} />);
    fireEvent.click(screen.getByRole("button", { name: "3" }));
    expect(onPageChange).toHaveBeenCalledWith(3);
  });

  it("disables prev on the first page and next on the last", () => {
    const { rerender } = render(<Pagination currentPage={1} totalPages={5} onPageChange={() => {}} />);
    expect(screen.getByRole("button", { name: PREV })).toBeDisabled();
    expect(screen.getByRole("button", { name: NEXT })).not.toBeDisabled();
    rerender(<Pagination currentPage={5} totalPages={5} onPageChange={() => {}} />);
    expect(screen.getByRole("button", { name: NEXT })).toBeDisabled();
  });

  it("steps relative to the current page via prev/next", () => {
    const onPageChange = vi.fn();
    render(<Pagination currentPage={3} totalPages={5} onPageChange={onPageChange} />);
    fireEvent.click(screen.getByRole("button", { name: NEXT }));
    fireEvent.click(screen.getByRole("button", { name: PREV }));
    expect(onPageChange).toHaveBeenNthCalledWith(1, 4);
    expect(onPageChange).toHaveBeenNthCalledWith(2, 2);
  });
});
