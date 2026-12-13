import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { StatCounter } from "./StatCounter";

describe("StatCounter", () => {
  it("renders the value and its label", () => {
    render(<StatCounter value="1.2K" label="Yorum" />);
    expect(screen.getByText("1.2K")).toBeInTheDocument();
    expect(screen.getByText("Yorum")).toBeInTheDocument();
  });
});
