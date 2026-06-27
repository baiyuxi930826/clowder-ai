---
feature_ids: [F192, F167]
topics: [harness-eval, eval-a2a, live-verdict]
doc_kind: harness-feedback
feedback_type: live-verdict
domain_id: eval:a2a
packet_id: 2026-06-27-eval-a2a-telemetry-provider-env-drift-fix
source_snapshot: "snapshot:bundle/2026-06-27-eval-a2a-telemetry-provider-env-drift-fix/snapshot"
---

# Live Verdict — 2026-06-27-eval-a2a-telemetry-provider-env-drift-fix

- Verdict: `fix`
- Phenomenon: The latest authenticated eval window on 2026-06-25 still saw all four required F153 telemetry endpoints return 503, and the live production API process running on June 27, 2026 (PID 1726) is still missing TELEMETRY_HMAC_SALT.
- Harness: F167/route-serial (route-serial (A2A handoff routing))
- Owner ask: Inject a non-empty TELEMETRY_HMAC_SALT into the live API environment, restart the production API process, and rerun the eval:a2a telemetry window to confirm all four telemetry endpoints recover from 503.
- Re-eval: A post-restart authenticated eval window returns non-503 responses for traces, trace stats, metrics, and metrics history, and eval:a2a no longer reports f167.runtime_eval.telemetry_provider_unavailable. at 2026-06-30T03:07:16.000Z

Evidence:
- snapshot:bundle/2026-06-27-eval-a2a-telemetry-provider-env-drift-fix/snapshot
- attribution:bundle/2026-06-27-eval-a2a-telemetry-provider-env-drift-fix/AR-2026-06-27-001
- metric:f167.runtime_eval.telemetry_provider_unavailable
- route-serial/f167.runtime_eval.telemetry_provider_unavailable
- F153/telemetry/initTelemetry

Counterarguments:
- The June 25, 2026 503 window could reflect a transient runtime incident unrelated to TELEMETRY_HMAC_SALT, though the same missing-salt bootstrap error has repeated across multiple restarts since June 18, 2026.
- The live runtime might have been repaired after the June 25, 2026 authenticated probe and before June 27, 2026, but the process has not restarted and /proc/1726/environ still shows no TELEMETRY_HMAC_SALT, so that recovery path is unlikely.
