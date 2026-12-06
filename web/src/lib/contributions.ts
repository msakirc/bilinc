/**
 * Edit-lock predicate (policy B). A contribution is editable only until its first
 * community vote; this mirrors the server triggers in db/edit_lock_after_vote.sql
 * (and the mobile copy in mobile/src/lib/contributions.ts). Uses vote-table
 * existence (embedded counts), NOT helpful_count (a net tally that can read
 * 0/negative while votes exist).
 */
export interface VoteCountEmbed {
  count: number;
}

export interface LockableItem {
  type: "review" | "fact";
  verification_status?: string | null;
  review_votes?: VoteCountEmbed[] | null;
  fact_checks?: VoteCountEmbed[] | null;
  fact_votes?: VoteCountEmbed[] | null;
}

const embedCount = (e?: VoteCountEmbed[] | null): number => e?.[0]?.count ?? 0;

export function isContributionLocked(item: LockableItem): boolean {
  if (item.type === "review") {
    return embedCount(item.review_votes) > 0;
  }
  // fact: locked if it left 'pending', or has any verification/helpful vote.
  // Missing status fails safe (locked).
  return (
    item.verification_status !== "pending" ||
    embedCount(item.fact_checks) > 0 ||
    embedCount(item.fact_votes) > 0
  );
}

/**
 * True when a Supabase error is the server edit-lock trigger rejecting a
 * post-vote edit (raised as `review_locked: …` / `fact_locked: …`). The client
 * gate hides Edit pre-emptively, but a vote could land between load and save —
 * this lets the save handler show the friendly lock copy instead of a raw error.
 */
export function isLockError(err: unknown): boolean {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === "object" && err !== null && "message" in err
        ? String((err as { message: unknown }).message)
        : "";
  return /review_locked|fact_locked/.test(msg);
}
