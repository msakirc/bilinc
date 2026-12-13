import { test, expect, type Page } from "@playwright/test";
import { TR } from "./selectors";
import { discoverListingId } from "./helpers";

// Web counterpart of the mobile review-edit flow. Authed project (low-rep
// storageState — reviews have no reputation gate). Self-contained: each test
// creates a FRESH review (guaranteed unlocked — no votes) then edits it, so the
// flow never depends on pre-seeded data. Real DB writes → gated behind
// E2E_ALLOW_WRITE.
//
// Proves the parts unit/RTL tests can't (they mock Supabase): RLS
// reviews_update_own actually ACCEPTS the owner's UPDATE, the form prefills, the
// "(düzenlendi)" marker renders, and the photo diff round-trips through Storage +
// review_photos RLS (insert_author on add, select_public on load, delete_author
// on remove).

// 1x1 transparent PNG — smallest valid upload for the photo round-trip.
const PNG_1x1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==",
  "base64",
);

// Navigate activity → open the Edit form for the card carrying `text`. The Edit
// link is only present while the review is unlocked (no votes), which a
// freshly-created review always is.
async function openEditFromActivity(page: Page, text: string) {
  await page.goto("/aktivite");
  await expect(page.getByRole("heading", { name: TR.activityTitle })).toBeVisible({ timeout: 30_000 });
  const card = page.locator("div.bg-bilinc-surface").filter({ hasText: text }).first();
  await expect(card).toBeVisible();
  await card.getByRole("link", { name: TR.activityEdit }).click();
  await expect(page.getByRole("heading", { name: TR.reviewEditTitle })).toBeVisible();
}

// Create a fresh, unlocked review with the given content; lands back on the
// listing page.
async function createReview(page: Page, listingId: string, content: string) {
  await page.goto(`/isletme/${listingId}/yorum-yaz`);
  await expect(page.getByRole("heading", { name: TR.bizWriteReview })).toBeVisible();
  await page.locator('form button[type="button"]').nth(4).click(); // 5th star (stars precede the photo/cancel buttons)
  await page.getByPlaceholder(TR.reviewContentPlaceholder).fill(content);
  await page.getByRole("button", { name: TR.reviewSubmit }).click();
  await expect(page).toHaveURL(new RegExp(`/isletme/${listingId}$`));
}

test.describe("review edit (own contribution)", () => {
  test.skip(
    process.env.E2E_ALLOW_WRITE !== "1" ||
      (!process.env.E2E_LOWREP_USER && !process.env.E2E_USER),
    "real DB write — set E2E_ALLOW_WRITE=1 (+ authed session) against staging",
  );

  test("prefills, saves via updateReview, and shows the edited marker", async ({ page }) => {
    const stamp = Date.now().toString().slice(-7);
    const created = `E2E review create ${stamp}`;
    const edited = `E2E review edited ${stamp}`;
    const id = await discoverListingId(page);

    await createReview(page, id, created);

    // --- open it from activity, confirm prefill, edit the content ---
    await openEditFromActivity(page, created);
    const contentBox = page.getByPlaceholder(TR.reviewContentPlaceholder);
    await expect(contentBox).toHaveValue(created); // prefill proven
    await contentBox.fill(edited);
    await page.getByRole("button", { name: TR.reviewUpdateSubmit }).click();

    // --- back on activity: new content + edited marker on that card ---
    await expect(page).toHaveURL(/\/aktivite$/);
    await expect(page.getByRole("heading", { name: TR.activityTitle })).toBeVisible({ timeout: 30_000 });
    const editedCard = page.locator("div.bg-bilinc-surface").filter({ hasText: edited }).first();
    await expect(editedCard).toBeVisible();
    await expect(editedCard.getByText(TR.editedMarker)).toBeVisible();
  });

  test("adds then removes a photo on edit (Storage + review_photos RLS)", async ({ page }) => {
    const stamp = Date.now().toString().slice(-7);
    const content = `E2E review photo ${stamp}`;
    const id = await discoverListingId(page);

    await createReview(page, id, content);

    // --- edit #1: add a photo (upload-on-edit → Storage + review_photos insert) ---
    await openEditFromActivity(page, content);
    await page.setInputFiles('[data-testid="review-photo-input"]', {
      name: "e2e.png",
      mimeType: "image/png",
      buffer: PNG_1x1,
    });
    await expect(page.getByTestId("review-remove-new-0")).toBeVisible(); // local preview appeared
    await page.getByRole("button", { name: TR.reviewUpdateSubmit }).click();
    await expect(page).toHaveURL(/\/aktivite$/);

    // --- edit #2: the uploaded photo now loads as an existing thumb (getReviewPhotos
    //     + review_photos select_public) → remove it (delete_author) ---
    await openEditFromActivity(page, content);
    const existingRemove = page.locator('[data-testid^="review-remove-existing-"]').first();
    await expect(existingRemove).toBeVisible({ timeout: 15_000 });
    await existingRemove.click();
    await page.getByRole("button", { name: TR.reviewUpdateSubmit }).click();
    await expect(page).toHaveURL(/\/aktivite$/);

    // --- edit #3: no existing thumbs remain — the delete persisted through RLS ---
    await openEditFromActivity(page, content);
    await expect(page.locator('[data-testid^="review-remove-existing-"]')).toHaveCount(0);
  });
});
