// web/scripts/sentinel/checks.mjs
import { makeCanary, probeRecent, probeSearch, probeOwnerChain } from './probes/canary.mjs';
import { probeWeb } from './probes/web.mjs';
import { makeSupabase, probeAnonRead, probeLoginSmoke } from './probes/supabase.mjs';
import { probeCertDays, probeStoreListing } from './probes/deps.mjs';
import { probeSentryFatals } from './probes/sentry.mjs';
import { makeCloudWatch, probeThrottle } from './probes/cloudwatch.mjs';
import { probeTableDivergence, probeCountsInBand } from './probes/integrity.mjs';
import { runJourney } from './probes/journey.mjs';

export function buildChecks(cfg) {
  const canary = makeCanary({ region: cfg.region, cognitoPoolId: cfg.cognitoPoolId, searchUrl: cfg.searchUrl, table: cfg.launchTable });
  const sb = (cfg.supabase.url && cfg.supabase.anonKey) ? makeSupabase(cfg.supabase) : null;
  // Always create the CloudWatch client (constructor is side-effect free); the probe skips
  // the network call when cloudwatch.enabled is false so tests can find the check by id.
  const cw = makeCloudWatch({ region: cfg.region });
  const domainHost = new URL(cfg.web.domainUrl).hostname;
  // Default to the guest smoke spec ONLY. search/business-detail depend on staging seed data
  // (helpers.discoverListingId throws "no listing found on staging") and can't be trusted against
  // prod until a prod-data-safe search assertion exists — widen via SENTINEL_JOURNEY_SPECS only
  // once a query known to hit the PROD catalog is used (P1-5).
  const journeySpecs = (process.env.SENTINEL_JOURNEY_SPECS || 'e2e/smoke.spec.ts').split(',');

  const checks = [
    // p1 availability
    { id: 'web-domain', plane: 'p1', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 15_000, probe: () => probeWeb(cfg.web.domainUrl, cfg.web.liveDataToken) },
    { id: 'web-cloudfront', plane: 'p1', severity: 'warn', tier: 'cheap', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeWeb(cfg.web.cloudfrontUrl, cfg.web.liveDataToken) },
    // p3 API contract
    { id: 'search-proxy', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 15_000, probe: () => probeSearch(canary.search, cfg.searchQuery) },
    { id: 'ddb-recent', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeRecent(canary.ddb, 'business') },
    ...(sb ? [{ id: 'supabase-anon', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 15_000, probe: () => probeAnonRead(sb) }] : []),
    ...(sb && cfg.supabase.smokeEmail ? [{ id: 'login-smoke', plane: 'p3', severity: 'page', tier: 'cheap', hardDownCapable: true, timeoutMs: 20_000, probe: () => probeLoginSmoke(sb, { email: cfg.supabase.smokeEmail, password: cfg.supabase.smokePassword }) }] : []),
    // p5 integrity
    { id: 'table-divergence', plane: 'p5', severity: 'page', tier: 'cheap', hardDownCapable: false, timeoutMs: 5_000, probe: () => probeTableDivergence(cfg) },
    { id: 'counts-in-band', plane: 'p5', severity: 'warn', tier: 'expensive', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeCountsInBand(canary.ddb) },
    { id: 'canary-owner-chain', plane: 'p5', severity: 'warn', tier: 'expensive', hardDownCapable: false, timeoutMs: 20_000, probe: () => probeOwnerChain(canary.ddb, canary.search, 'Tevo') },
    // p6 deps
    { id: 'cert-domain', plane: 'p6', severity: 'page', tier: 'cheap', hardDownCapable: false, timeoutMs: 12_000, probe: () => probeCertDays(domainHost, 14) },
    ...(cfg.stores.playUrl ? [{ id: 'store-play', plane: 'p6', severity: 'warn', tier: 'cheap', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeStoreListing(cfg.stores.playUrl, ['Bilinç']) }] : []),
    ...(cfg.stores.appStoreUrl ? [{ id: 'store-appstore', plane: 'p6', severity: 'warn', tier: 'cheap', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeStoreListing(cfg.stores.appStoreUrl, ['Bilinç']) }] : []),
    // ddb-throttle is always registered; probe is a no-op skip when cloudwatch is disabled
    { id: 'ddb-throttle', plane: 'p6', severity: 'warn', tier: 'telemetry', hardDownCapable: false, gatedByLoad: true, timeoutMs: 15_000, probe: () => cfg.cloudwatch.enabled ? probeThrottle(cw, cfg.launchTable) : Promise.resolve({ ok: true, evidence: 'cloudwatch disabled' }) },
    // p4 telemetry (advisory)
    ...(cfg.sentry.token ? [
      { id: 'sentry-web', plane: 'p4', severity: 'warn', tier: 'telemetry', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeSentryFatals(cfg.sentry, cfg.sentry.webProject) },
      { id: 'sentry-mobile', plane: 'p4', severity: 'warn', tier: 'telemetry', hardDownCapable: false, timeoutMs: 15_000, probe: () => probeSentryFatals(cfg.sentry, cfg.sentry.mobileProject) },
    ] : []),
    // p2 journey (expensive)
    { id: 'web-journey', plane: 'p2', severity: 'page', tier: 'expensive', hardDownCapable: false, timeoutMs: 180_000, probe: () => runJourney({ baseUrl: cfg.web.domainUrl, specs: journeySpecs }) },
  ];
  return checks;
}
