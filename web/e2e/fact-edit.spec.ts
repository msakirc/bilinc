import { test, expect } from "@playwright/test";
import { TR } from "./selectors";
import { login, discoverListingId } from "./helpers";

// Web counterpart of the mobile fact-edit flow. NOT an .authed spec: fact CREATE
// needs reputation >= 100, but the shared authed storageState is the low-rep seed
// user (auth.setup.ts). So this logs in the HIGH-REP user (E2E_USER) itself, in
// the guest project. Self-contained: creates a fresh pending (unlocked) fact then
// edits it. Real DB writes → gated behind E2E_ALLOW_WRITE.
//
// Proves what unit tests can't: RLS facts_update_own ACCEPTS the owner's UPDATE,
// evidence_url round-trips, statement/category/evidence prefill, and the
// "(düzenlendi)" marker renders.

test.describe("fact edit (own contribution)", () => {
  test.skip(
    process.env.E2E_ALLOW_WRITE !== "1" || !process.env.E2E_USER,
    "real DB write + high-rep user — set E2E_ALLOW_WRITE=1 + E2E_USER against staging",
  );

  test("prefills statement/category/evidence, saves via updateFact, shows the edited marker", async ({ page }) => {
    await login(page, process.env.E2E_USER!, process.env.E2E_PASS!);

    const stamp = Date.now().toString().slice(-7);
    const created = `E2E dogrulanabilir bilgi olusturuldu ${stamp}`; // >= 20 chars
    const edited = `E2E dogrulanabilir bilgi duzenlendi ${stamp}`;
    const evidence = `https://example.com/e2e-${stamp}`;
    const id = await discoverListingId(page);

    // --- create a fresh, pending (unlocked) fact ---
    await page.goto(`/isletme/${id}/bilgi-ekle`);
    await expect(page.getByRole("heading", { name: TR.bizAddFact })).toBeVisible();
    // fail loud if the seed user turns out to be low-rep (gate would swallow the form)
    await expect(page.getByText(TR.factLowRepTitle)).toHaveCount(0);
    await page.locator("#fact-category").selectOption("safety");
    await page.locator("#fact-statement").fill(created);
    await page.locator("#fact-evidence").fill(evidence);
    await page.getByRole("checkbox").check(); // truth guarantee (create-only)
    await page.getByRole("button", { name: TR.factSubmit }).click();
    await expect(page).toHaveURL(new RegExp(`/isletme/${id}$`));

    // --- open it from activity → facts tab ---
    await page.goto("/aktivite");
    await expect(page.getByRole("heading", { name: TR.activityTitle })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: TR.activityFactsTab }).click();
    const card = page.locator("div.bg-bilinc-surface").filter({ hasText: created }).first();
    await expect(card).toBeVisible();
    await card.getByRole("link", { name: TR.activityEdit }).click();

    // --- edit form is prefilled (statement + category + evidence) ---
    await expect(page.getByRole("heading", { name: TR.factEditTitle })).toBeVisible();
    const stmt = page.locator("#fact-statement");
    await expect(stmt).toHaveValue(created); // prefill proven
    await expect(page.locator("#fact-category")).toHaveValue("safety");
    await expect(page.locator("#fact-evidence")).toHaveValue(evidence);
    await stmt.fill(edited);
    await page.getByRole("button", { name: TR.factUpdateSubmit }).click();

    // --- back on activity: edited statement + marker on the facts tab ---
    await expect(page).toHaveURL(/\/aktivite$/);
    await expect(page.getByRole("heading", { name: TR.activityTitle })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: TR.activityFactsTab }).click();
    const editedCard = page.locator("div.bg-bilinc-surface").filter({ hasText: edited }).first();
    await expect(editedCard).toBeVisible();
    await expect(editedCard.getByText(TR.editedMarker)).toBeVisible();
  });
});
