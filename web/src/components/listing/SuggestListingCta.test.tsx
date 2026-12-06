import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const router = vi.hoisted(() => ({ push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { SuggestListingCta } from "./SuggestListingCta";

beforeEach(() => router.push.mockReset());

describe("SuggestListingCta", () => {
  it("routes to the suggestion form on click", () => {
    render(<SuggestListingCta />);
    fireEvent.click(screen.getByTestId("suggest-listing-cta"));
    expect(router.push).toHaveBeenCalledWith("/kayit-oner");
  });
});
