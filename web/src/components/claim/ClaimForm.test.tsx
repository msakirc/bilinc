import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { isValidVKN } from "@/lib/vkn";

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const store = vi.hoisted(() => ({ state: { user: null as { id: string } | null } }));
vi.mock("@/store/auth", () => ({
  useAuthStore: (sel?: (s: typeof store.state) => unknown) => (sel ? sel(store.state) : store.state),
}));

const db = vi.hoisted(() => ({ createClaim: vi.fn() }));
vi.mock("@/lib/database", () => ({ DatabaseService: db }));

// Stub the success-branch handoff so we only assert the swap, not its QR guts.
vi.mock("./MobileHandoff", () => ({
  MobileHandoff: ({ claimId }: { claimId: string }) => <div data-testid="handoff">{claimId}</div>,
}));

const { ClaimForm } = await import("./ClaimForm");

// A real, checksum-valid VKN (brute-forced via the real validator).
const VALID_VKN = (() => {
  for (let d = 0; d <= 9; d++) {
    const v = "123456789" + d;
    if (isValidVKN(v)) return v;
  }
  throw new Error("no valid VKN found for prefix");
})();

const vknInput = () => screen.getByTestId("claim-vkn-input");
const consentBox = () => screen.getByTestId("claim-consent-checkbox");
const form = () => screen.getByTestId("claim-form");
const errorText = () => screen.queryByTestId("claim-error")?.textContent ?? "";

function fillValid() {
  fireEvent.change(vknInput(), { target: { value: VALID_VKN } });
  fireEvent.click(consentBox());
}

beforeEach(() => {
  store.state.user = { id: "u1" };
  router.replace.mockReset();
  db.createClaim.mockReset().mockResolvedValue("claim-123");
});

describe("ClaimForm", () => {
  it("enables submit only once a valid VKN and KVKK consent are present", () => {
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    const btn = screen.getByTestId("claim-submit-btn");
    expect(btn).toBeDisabled();
    fireEvent.change(vknInput(), { target: { value: VALID_VKN } });
    expect(btn).toBeDisabled(); // consent still missing
    fireEvent.click(consentBox());
    expect(btn).toBeEnabled();
  });

  it("rejects an invalid VKN", () => {
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    fireEvent.change(vknInput(), { target: { value: "123" } });
    fireEvent.click(consentBox());
    fireEvent.submit(form());
    expect(errorText()).toContain("panel:claim.errors.invalidVkn");
    expect(db.createClaim).not.toHaveBeenCalled();
  });

  it("requires the KVKK consent box", () => {
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    fireEvent.change(vknInput(), { target: { value: VALID_VKN } });
    fireEvent.submit(form());
    expect(errorText()).toContain("panel:claim.errors.consentRequired");
    expect(db.createClaim).not.toHaveBeenCalled();
  });

  it("sends an unauthenticated user to /giris instead of submitting", () => {
    store.state.user = null;
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    fillValid();
    fireEvent.submit(form());
    expect(router.replace).toHaveBeenCalledWith("/giris");
    expect(db.createClaim).not.toHaveBeenCalled();
  });

  it("creates the claim then hands off to mobile verification", async () => {
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    fillValid();
    fireEvent.click(screen.getByTestId("claim-submit-btn"));
    await waitFor(() =>
      expect(db.createClaim).toHaveBeenCalledWith(
        expect.objectContaining({
          listingId: "l1",
          userId: "u1",
          role: "owner",
          verificationMethod: "video",
          taxNumber: VALID_VKN,
        }),
      ),
    );
    expect(await screen.findByTestId("handoff")).toHaveTextContent("claim-123");
  });

  it("maps a duplicate-claim error to the duplicate message", async () => {
    db.createClaim.mockRejectedValue(new Error("duplicate key value 23505"));
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    fillValid();
    fireEvent.click(screen.getByTestId("claim-submit-btn"));
    await waitFor(() => expect(errorText()).toContain("panel:claim.errors.duplicate"));
  });

  it("falls back to a generic error for other failures", async () => {
    db.createClaim.mockRejectedValue(new Error("network blip"));
    render(<ClaimForm listingId="l1" listingName="Acme" />);
    fillValid();
    fireEvent.click(screen.getByTestId("claim-submit-btn"));
    await waitFor(() => expect(errorText()).toContain("panel:claim.errors.generic"));
  });
});
