---
feature_ids: [F192, F167]
topics: [harness-eval, eval-a2a, live-verdict]
doc_kind: harness-feedback
feedback_type: live-verdict
domain_id: eval:a2a
packet_id: 2026-06-28-eval-a2a-telemetry-hmac-salt-missing
source_snapshot: "snapshot:bundle/2026-06-28-eval-a2a-telemetry-hmac-salt-missing/snapshot"
---

# Live Verdict — 2026-06-28-eval-a2a-telemetry-hmac-salt-missing

- Verdict: `fix`
- Phenomenon: The 2026-06-27 eval snapshot and a fresh 2026-06-28 runtime check both show all four required telemetry endpoints unavailable. The API process on port 3004 is still running without TELEMETRY_HMAC_SALT, so eval:a2a remains blind.
- Harness: F167/route-serial (route-serial (A2A handoff routing))
- Owner ask: Restore a non-empty TELEMETRY_HMAC_SALT in the live API runtime config, restart the 3004 service, and verify /api/telemetry/{traces,traces/stats,metrics,metrics/history} stop returning 503.
- Re-eval: A follow-up eval sees unavailable_endpoints=0 and unavailable_rate=0 for the four required telemetry endpoints. at 2026-07-01T03:05:33+00:00

Evidence:
- snapshot:bundle/2026-06-28-eval-a2a-telemetry-hmac-salt-missing/snapshot
- attribution:bundle/2026-06-28-eval-a2a-telemetry-hmac-salt-missing/AR-2026-06-27-001
- metric:f167.runtime_eval.telemetry_provider_unavailable
- metric:f167.runtime_eval.required_telemetry_endpoints
- route-serial/f167.runtime_eval.telemetry_provider_unavailable
- F153/telemetry/initTelemetry

Counterarguments:
- The 2026-06-27 snapshot window was brief, so a transient auth/session failure could mimic full provider unavailability; however the same 4/4 failure already appeared in the 2026-06-20 snapshot.
- The evidence proves sustained unavailability, but not whether the config drift came from installer bypass or later manual mutation of the live .env.
