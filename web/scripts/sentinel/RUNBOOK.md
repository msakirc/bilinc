# web/scripts/sentinel/RUNBOOK.md
## Bilinç Sentinel — ops
Run: `node scripts/sentinel/index.mjs` (cwd = web/). Managed as the `bilinc_sentinel` hub target.
Dry-run (no Telegram): leave the token unset → incidents print to stdout.
State: `scripts/sentinel/state/sentinel-state.json` · heartbeat `…/sentinel.heartbeat`.

### Go-live checklist
- [ ] `SENTINEL_LAUNCH_TABLE` == the table the apps are actually cut over to at launch.
- [ ] `SENTINEL_WEB_TABLE` / `SENTINEL_MOBILE_TABLE` mirror sst.config.ts / eas.json (divergence check).
- [ ] Sentry DSN turned ON in eas.json prod + web env; `SENTINEL_SENTRY_TOKEN` set (else p4 skips).
- [ ] Telegram admin chat is a PRIVATE 1:1 (not a group — group members share chat.id, §9).
- [ ] Dead-man's-switch external monitor created; `SENTINEL_DEADMAN_URL` set; grace = 2×cheap + restart budget.
- [ ] Prod smoke account created: zero reputation, excluded from analytics/moderation, password rotated independently.
- [ ] Scoped CloudWatch IAM (GetMetricData only) in <AWS_ACCOUNT_ID> if `SENTINEL_CW_ENABLED=1`.
- [ ] Confirmed no EAS Update/OTA channel in use (else add an OTA-channel check — see spec §12).
- If SENTINEL_CW_ENABLED=1, set AWS_PROFILE (in .env.sentinel) to a scoped GetMetricData-only IAM user in account <AWS_ACCOUNT_ID> — NEVER bilinc-prod. The registry sets no AWS_PROFILE, so the default cred chain must resolve to that scoped user.
- [ ] Validated against TEST (hdfmo) env first, then PROD.
