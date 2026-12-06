import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { StarRating } from "./StarRating";

describe("StarRating", () => {
  it("renders maxStars stars, disabled and presentational by default", () => {
    render(<StarRating rating={3} />);
    const stars = screen.getAllByRole("button", { hidden: true });
    expect(stars).toHaveLength(5);
    stars.forEach((b) => expect(b).toBeDisabled());
    expect(screen.getByRole("img")).toBeInTheDocument();
  });

  it("respects a custom maxStars", () => {
    render(<StarRating rating={2} maxStars={10} />);
    expect(screen.getAllByRole("button", { hidden: true })).toHaveLength(10);
  });

  it("is a group and reports the 1-based star on click when interactive", () => {
    const onChange = vi.fn();
    render(<StarRating rating={0} interactive onChange={onChange} />);
    expect(screen.getByRole("group")).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole("button")[2]);
    expect(onChange).toHaveBeenCalledWith(3);
  });

  it("never calls onChange when not interactive (disabled stars)", () => {
    const onChange = vi.fn();
    render(<StarRating rating={4} onChange={onChange} />);
    fireEvent.click(screen.getAllByRole("button", { hidden: true })[0]);
    expect(onChange).not.toHaveBeenCalled();
  });
});
