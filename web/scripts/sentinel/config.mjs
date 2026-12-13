// web/scripts/sentinel/config.mjs
import { resolve } from 'node:path';

const DIR = resolve(process.cwd(), 'scripts/sentinel');

export function loadConfig(env = process.env) {
  const launchTable = env.SENTINEL_LAUNCH_TABLE;
  if (!launchTable) throw new Error('SENTINEL_LAUNCH_TABLE is required');
  return {
    region: env.NEXT_PUBLIC_AWS_REGION || 'eu-central-1',
    cognitoPoolId: env.NEXT_PUBLIC_COGNITO_IDENTITY_POOL_ID || 'eu-central-1:00000000-0000-0000-0000-000000000000',
    searchUrl: env.NEXT_PUBLIC_SEARCH_URL || 'https://<search-proxy-id>.lambda-url.eu-central-1.on.aws/',
    launchTable,
    webTable: env.SENTINEL_WEB_TABLE || launchTable,
    mobileTable: env.SENTINEL_MOBILE_TABLE || launchTable,
    supabase: {
      url: env.SENTINEL_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '',
      anonKey: env.SENTINEL_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '',
      smokeEmail: env.SENTINEL_SMOKE_EMAIL || '',
      smokePassword: env.SENTINEL_SMOKE_PASSWORD || '',
    },
    web: {
      domainUrl: env.SENTINEL_WEB_URL || 'https://xn--bilin-2ra.net/',
      cloudfrontUrl: env.SENTINEL_CLOUDFRONT_URL || 'https://<distribution-id>.cloudfront.net/',
      liveDataToken: env.SENTINEL_WEB_TOKEN || 'Bilinç',
    },
    sentry: {
      org: env.SENTRY_ORG || 'bilincnet',
      apiHost: env.SENTRY_API_HOST || 'https://de.sentry.io', // EU-region org (bilincnet); NOT sentry.io
      webProject: env.SENTRY_WEB_PROJECT || 'bilinc-web',
      mobileProject: env.SENTRY_MOBILE_PROJECT || 'bilinc-mobile',
      token: env.SENTINEL_SENTRY_TOKEN || '',
    },
    cloudwatch: { enabled: env.SENTINEL_CW_ENABLED === '1', tables: [launchTable] },
    stores: {
      appStoreUrl: env.SENTINEL_APPSTORE_URL || '',
      playUrl: env.SENTINEL_PLAY_URL || '',
    },
    telegram: {
      token: env.SENTINEL_TELEGRAM_TOKEN || env.YASAR_USTA_BOT_TOKEN || '',
      chatId: env.TELEGRAM_ADMIN_CHAT_ID || '',
      dryRun: !(env.SENTINEL_TELEGRAM_TOKEN || env.YASAR_USTA_BOT_TOKEN) || !env.TELEGRAM_ADMIN_CHAT_ID,
    },
    searchQuery: env.SENTINEL_SEARCH_QUERY || 'Market',
    deadmanUrl: env.SENTINEL_DEADMAN_URL || '',
    catalogLoadRunning: env.SENTINEL_LOAD_RUNNING === '1', // set true while catalog_load target runs
    cadences: {
      cheapMs: Number(env.SENTINEL_CHEAP_MS || 150_000),      // ~2.5 min
      telemetryMs: Number(env.SENTINEL_TELEMETRY_MS || 300_000), // 5 min
      expensiveMs: Number(env.SENTINEL_EXPENSIVE_MS || 1_500_000), // 25 min
    },
    paths: {
      state: resolve(DIR, 'state/sentinel-state.json'),
      heartbeat: resolve(DIR, 'state/sentinel.heartbeat'),
    },
    failThreshold: 2,
    crashLimit: Number(env.SENTINEL_CRASH_LIMIT || 3),
  };
}
