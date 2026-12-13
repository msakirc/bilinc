// web/scripts/sentinel/lib/breaker.mjs
// A restart-loop = repeated process starts with no fully-successful cheap tick in between.
// The hub restarts us on every crash; only a successful tick proves we can actually watch.
export function onStart(state) { state.crash.consecutiveCrashes += 1; }
export function onSuccessfulTick(state, now) { state.crash.consecutiveCrashes = 0; state.crash.lastSuccessfulTick = now; }
export function shouldPageDegraded(state, limit) { return state.crash.consecutiveCrashes >= limit; }
