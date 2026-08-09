# Review Request: jd.luccc.uk auth-expiry PWA cache hotfix

Review-Target-ID: jd-auth-cache-fix
Branch: codex/jd-auth-cache-fix

## Original requirement

Operator reported that the production frontend at `https://jd.luccc.uk/` was completely broken and asked for the cause to be identified and fixed.

Observed production behavior:

- A previously authenticated browser rendered a cached application shell with no usable layout.
- The three versioned theme stylesheets were received as login HTML after the session expired and therefore exposed zero CSS rules.
- The active service worker precached `/` and retained the default page/document runtime caches.
- A server-side valid-session probe returned the same CSS files as `200 text/css`, isolating the failure to stale protected-document caching rather than missing release files.

## What changed

- Disable start-URL precaching (`cacheStartUrl: false`).
- Disable default page/document runtime caching (`extendDefaultRuntimeCaching: false`).
- Add an explicit `NetworkOnly` rule for every document navigation.
- Add a regression test that captures the PWA plugin configuration and checks the protected-navigation boundary.
- Record the incident diagnosis under `docs/bug-report/jd-auth-expiry-pwa-cache/`.

## Architecture ownership

- Architecture cell: web delivery / PWA cache policy
- Map delta: none
- Why: this changes only cache behavior at the existing Next.js service-worker boundary; it adds no Store, Queue, Router, Adapter, Dispatcher, or Binding.

## Verification evidence

- `node --test packages/web/test/next-config.test.cjs`: 6 passed, 0 failed.
- `pnpm exec biome check ...`: 0 errors.
- `pnpm --filter @agent-studio/web lint`: exit 0, repository-existing warnings only.
- `node packages/web/eslint-plugins/no-hardcoded-colors.test.js`: passed.
- `NODE_OPTIONS=--max-old-space-size=4096 pnpm --filter @agent-studio/web build`: exit 0.
- Built `public/sw.js`: no root precache, no `start-url` cache, and navigation uses `NetworkOnly`.
- Full web Vitest baseline: 4211 passed, 20 unrelated visual/role contract failures in files untouched by this hotfix.
- Root `pnpm check`: all stages through the 108-pass production release contract succeeded; Windows-only profile isolation later failed on nine temp-directory `EPERM` cleanups and one unavailable `/bin/bash` probe.
- Root artifact hygiene: no media or design artifacts.

## Review focus

1. Does the explicit navigation `NetworkOnly` matcher cover protected document loads without interfering with API, socket, image, font, or push-notification behavior?
2. Are `cacheStartUrl: false`, `dynamicStartUrl: false`, and `extendDefaultRuntimeCaching: false` the correct fail-closed combination for an auth-gated homepage?
3. Is there any upgrade, rollback, or previously installed-worker edge case that should block production release?

## Open questions

- Technical: an already-expired client cannot fetch the protected new worker until it signs in once; after sign-in, the updated worker installs and prevents recurrence. Confirm this one-time recovery constraint is acceptable and does not require an Nginx/auth-layer change.
- Value decision: none.

## Review result

APPROVE — no P1/P2 findings. The reviewer requested one non-blocking P3 assertion that the navigation `NetworkOnly` rule remains first; it was added and independently rechecked with 6/6 focused tests passing. Final rereview found no remaining P1/P2/P3 findings.
