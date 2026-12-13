export interface VotePercents { truePct: number; falsePct: number; }

// Verify/dispute counts -> rounded percentages that always sum to 100.
export function votePercents(verify: number, dispute: number): VotePercents {
  const total = verify + dispute;
  if (total === 0) return { truePct: 50, falsePct: 50 };
  const truePct = Math.round((verify / total) * 100);
  return { truePct, falsePct: 100 - truePct };
}

// Categories that threaten a body — earn the full-width safety-alert frame.
export const ALERT_CATEGORIES = ["safety", "health"] as const;

const FRESH_DAYS_DEFAULT = 90;
const DAY_MS = 86_400_000;

interface DatedFact { created_at?: string | null }

// Tiered freshness for the home safety-alert band (philosophy "C"):
// newest harm-facts first; any older than `freshDays` are kept but flagged
// `isFresh: false` so the UI can mute them as "ongoing" instead of dropping
// the band to empty when the ministry feed is quiet. Input is assumed already
// ordered newest-first (the query does this); we only annotate + cap.
export function tierSafetyAlerts<T extends DatedFact>(
  facts: T[],
  nowMs: number,
  freshDays = FRESH_DAYS_DEFAULT,
): Array<T & { isFresh: boolean }> {
  const cutoff = nowMs - freshDays * DAY_MS;
  return facts.map((f) => {
    const ts = f.created_at ? Date.parse(f.created_at) : NaN;
    const isFresh = Number.isFinite(ts) && ts >= cutoff;
    return { ...f, isFresh };
  });
}

export interface FactCount { verifiedCount: number; hasTagsis: boolean; }
interface FactRow { listing_id: string; category: string; verification_status: string; }

// Per-listing verified-fact count + tağşiş flag (a verified `safety` fact).
// Only listings with >=1 verified fact appear in the map.
export function tallyFactCounts(rows: FactRow[]): Record<string, FactCount> {
  const out: Record<string, FactCount> = {};
  for (const r of rows) {
    if (r.verification_status !== "verified") continue;
    const cur = out[r.listing_id] ?? { verifiedCount: 0, hasTagsis: false };
    cur.verifiedCount += 1;
    if (r.category === "safety") cur.hasTagsis = true;
    out[r.listing_id] = cur;
  }
  return out;
}
