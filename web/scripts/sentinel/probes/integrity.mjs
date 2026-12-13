// Divergence guard: the app serving a table nobody loaded is the highest-probability cutover
// incident. webTable is the deployed NEXT_PUBLIC_DYNAMODB_TABLE; mobileTable is operator-set
// (a shipped binary can't be introspected — see spec §5.4).
export async function probeTableDivergence({ launchTable, webTable, mobileTable }) {
  const bad = [];
  if (webTable !== launchTable) bad.push(`web=${webTable}`);
  if (mobileTable !== launchTable) bad.push(`mobile=${mobileTable}`);
  return bad.length === 0
    ? { ok: true, evidence: `all apps on ${launchTable}` }
    : { ok: false, evidence: `table divergence vs ${launchTable}: ${bad.join(', ')}` };
}

// Counts-in-band: recent business count must be within [min, ∞). Uses the canary ddb client.
export async function probeCountsInBand(ddb, { minBusiness = 1 } = {}) {
  try {
    const items = await ddb.getRecentByType('business', 5);
    return items.length >= Math.min(minBusiness, 5)
      ? { ok: true, evidence: `serving returns businesses` }
      : { ok: false, evidence: `serving business count below floor` };
  } catch (e) { return { ok: false, evidence: `counts: ${e.message || e}` }; }
}
