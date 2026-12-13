import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { FilterTabs } from "./FilterTabs";

const tabs = [
  { key: "all", label: "All" },
  { key: "mine", label: "Mine" },
];

describe("FilterTabs", () => {
  it("renders one tab button per item", () => {
    render(<FilterTabs tabs={tabs} value="all" onChange={() => {}} />);
    expect(screen.getAllByRole("tab")).toHaveLength(2);
  });

  it("marks only the active tab aria-selected", () => {
    render(<FilterTabs tabs={tabs} value="mine" onChange={() => {}} />);
    expect(screen.getByRole("tab", { name: "Mine" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "false");
  });

  it("calls onChange with the tab key on click", () => {
    const onChange = vi.fn();
    render(<FilterTabs tabs={tabs} value="all" onChange={onChange} />);
    fireEvent.click(screen.getByRole("tab", { name: "Mine" }));
    expect(onChange).toHaveBeenCalledWith("mine");
  });

  it("applies a per-tab testid when a builder is given", () => {
    render(<FilterTabs tabs={tabs} value="all" onChange={() => {}} testid={(k) => `tab-${k}`} />);
    expect(screen.getByTestId("tab-mine")).toBeInTheDocument();
  });
});
