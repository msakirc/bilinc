import { test, expect } from "@playwright/test";
import {
  fixtureToken, fixtureUserId, seedListing, seedReview, seedFact, seedReport,
  getRow, type SeedCtx,
} from "./fixtures";

// End-to-end content-report moderation, self-seeded against staging: file a
// report -> see it in the admin queue (/yonetim/bildirimler) -> hide -> the row
// disappears AND the underlying content is removed/retracted in the DB.
// Double gated: admin session + E2E_ALLOW_WRITE=1. Mirrors
// admin-mutations.write.admin.spec.ts (creator seeds the listing, actor authors
// the UGC, and the reports are filed by the actor — reporter_id = auth.uid()).

const WRITE = process.env.E2E_ALLOW_WRITE === "1";
const ACTOR = process.env.E2E_FIXTURE_USER;
const APASS = process.env.E2E_FIXTURE_PASS;
const CREATOR = process.env.E2E_BIZOWNER_USER;
const CPASS = process.env.E2E_BIZOWNER_PASS;

let actor: SeedCtx;
let creator: SeedCtx;

test.describe("content report moderation (write, self-seeded)", () => {
  test.skip(!process.env.E2E_ADMIN_USER, "needs admin session (E2E_ADMIN_USER)");
  test.skip(!WRITE, "write flows gated behind E2E_ALLOW_WRITE=1");
  test.skip(!ACTOR || !APASS, "needs the fixture/actor user (E2E_FIXTURE_USER)");
  test.skip(!CREATOR || !CPASS, "needs the creator user (E2E_BIZOWNER_USER)");

  test.beforeAll(async () => {
    const at = await fixtureToken(ACTOR!, APASS!);
    actor = { token: at, userId: await fixtureUserId(at) };
    const ct = await fixtureToken(CREATOR!, CPASS!);
    creator = { token: ct, userId: await fixtureUserId(ct) };
  });

  test("report a review -> hide removes it AND resolves the report", async ({ page }) => {
    const listing = await seedListing(creator, "E2E Report Hide Review");
    const review = await seedReview(actor, listing.id);
    // Creator reports the actor's review (distinct reporter — RLS allows it).
    const report = await seedReport(creator, "review", review.id);

    await page.goto("/yonetim/bildirimler");
    const row = page.getByTestId(`admin-report-row-${report.id}`);
    await expect(row).toBeVisible();

    await page.getByTestId(`admin-report-hide-${report.id}`).click();
    await expect(row).toBeHidden();

    // Backend side-effects: the review is removed and the report is actioned.
    // Read as the AUTHOR (actor) — once hidden, `status='removed'` makes the row
    // RLS-invisible to anon (reviews_select_active USING status='active'); the
    // author still sees own content via reviews_select_own.
    const hidden = await getRow<{ status: string }>("reviews", review.id, "status", actor.token);
    expect(hidden?.status).toBe("removed");
    const resolved = await getRow<{ status: string }>("content_reports", report.id, "status", creator.token);
    expect(resolved?.status).toBe("actioned");
  });

  test("report a fact -> hide retracts it", async ({ page }) => {
    const listing = await seedListing(creator, "E2E Report Hide Fact");
    let fact: { id: string };
    try {
      fact = await seedFact(actor, listing.id);
    } catch (e) {
      test.skip(/row-level security/.test(String(e)), "facts insert is reputation-gated (computed) — seed needs service_role");
      throw e;
    }
    const report = await seedReport(creator, "fact", fact.id);

    await page.goto("/yonetim/bildirimler");
    const row = page.getByTestId(`admin-report-row-${report.id}`);
    await expect(row).toBeVisible();

    await page.getByTestId(`admin-report-hide-${report.id}`).click();
    await expect(row).toBeHidden();

    // Read as the AUTHOR — a retracted fact is RLS-invisible to anon
    // (facts_select_public USING verification_status != 'retracted').
    const retracted = await getRow<{ verification_status: string }>("facts", fact.id, "verification_status", actor.token);
    expect(retracted?.verification_status).toBe("retracted");
  });

  test("report a review -> dismiss leaves the content untouched", async ({ page }) => {
    const listing = await seedListing(creator, "E2E Report Dismiss");
    const review = await seedReview(actor, listing.id);
    const report = await seedReport(creator, "review", review.id);

    await page.goto("/yonetim/bildirimler");
    const row = page.getByTestId(`admin-report-row-${report.id}`);
    await expect(row).toBeVisible();

    await page.getByTestId(`admin-report-dismiss-${report.id}`).click();
    await expect(row).toBeHidden();

    // Dismiss resolves the report but must NOT remove the review.
    const kept = await getRow<{ status: string }>("reviews", review.id, "status");
    expect(kept?.status).toBe("active");
    const dismissed = await getRow<{ status: string }>("content_reports", report.id, "status", creator.token);
    expect(dismissed?.status).toBe("dismissed");
  });
});
