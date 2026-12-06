/**
 * Edit-lock predicate (policy B). A contribution is editable only until its first
 * community vote; this mirrors the server triggers in db/edit_lock_after_vote.sql.
 * Uses vote-table existence (embedded counts), NOT helpful_count (a net tally that
 * can read 0/negative while votes exist).
 */
export interface VoteCountEmbed {
  count: number;
}

export interface LockableItem {
  type: 'review' | 'fact';
  verification_status?: string | null;
  review_votes?: VoteCountEmbed[] | null;
  fact_checks?: VoteCountEmbed[] | null;
  fact_votes?: VoteCountEmbed[] | null;
}

const embedCount = (e?: VoteCountEmbed[] | null): number => e?.[0]?.count ?? 0;

export function isContributionLocked(item: LockableItem): boolean {
  if (item.type === 'review') {
    return embedCount(item.review_votes) > 0;
  }
  // fact: locked if it left 'pending', or has any verification/helpful vote.
  // Missing status fails safe (locked).
  return (
    item.verification_status !== 'pending' ||
    embedCount(item.fact_checks) > 0 ||
    embedCount(item.fact_votes) > 0
  );
}
