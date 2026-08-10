---
doc_kind: incident
created: 2026-08-09
---

# `jd.luccc.uk` expired-session PWA cache incident

## Bug diagnosis capsule

| Field | Evidence |
| --- | --- |
| Symptom | After the production login cookie expires, the protected workbench can still appear, but its activity bar, three-column shell, theme tokens, and controls are effectively unstyled. The expected behavior is an immediate redirect to `/login`. |
| Evidence | Production release `9ce5d3c52bbf` and ports `3003/3004` were healthy. The browser parsed `0` rules from the three `?v=workbench-2026` stylesheets, while Nginx logged `302` for those styles and protected APIs. The live `sw.js` precache contained `/` plus the queryless vendor CSS files. A server-local valid-session probe returned `200 text/css` for all three queried stylesheets. |
| Root cause | `next-pwa` was configured with `dynamicStartUrl: false`, which precached `/`, and `extendDefaultRuntimeCaching: true`, which retained page/document caches. An expired browser session could therefore receive the protected app shell from the Service Worker instead of reaching the auth gate. Cache-busted CSS was not in precache, reached Nginx without a valid cookie, followed the login redirect, and became HTML parsed as an empty stylesheet. |
| Diagnostic strategy | Correlate browser CSS rule counts and screenshots with source-host file hashes, direct port responses, valid-session probes, the generated Service Worker manifest, and bounded Nginx access logs. |
| Timeout strategy | If the generated worker still precaches `/` after one configuration change, inspect the pinned `@ducanh2912/next-pwa@10.2.9` generation path before making another change. |
| Warning strategy | Stop after three ineffective fixes or if a change requires caching authenticated HTML under another cache name. Do not treat a styled but API-disconnected shell as recovery. |
| User-visible correction | Expired sessions navigate to the real network response and are redirected to `/login`; the Service Worker remains available for push notifications and non-document static assets. |
| Acceptance | `next-config.test.cjs` proves start-URL and default document caching are disabled and navigation is `NetworkOnly`; a production build's `sw.js` must not precache `url:"/"`; public unauthenticated navigation must redirect to login; a valid-session probe must return CSS and API content types. |

## Reproduction

1. Install the production Service Worker while authenticated.
2. Let the `jd_gate` cookie expire or invalidate it.
3. Navigate to `/` with the prior Service Worker still controlling the origin.
4. Observe a cached workbench shell, repeated protected API redirects, and login HTML returned for the three cache-busted stylesheets.

## Fix

- Disable start-URL precaching and dynamic start-URL caching.
- Do not extend the package's default page/document runtime caches.
- Register an explicit `NetworkOnly` rule for document navigations.
- Exclude every auth-gated `/vendor/**/*.css` file at next-pwa's
  `publicExcludes` stage; `workboxOptions.exclude` is too late because the
  plugin has already converted `public/` files into additional manifest
  entries.
- Register an explicit `NetworkOnly` rule for `/vendor/` stylesheet requests.
- Move the three known poisoned stylesheet URLs from `?v=workbench-2026` to
  `?v=auth-cache-20260810`, so a browser still controlled by the old worker
  recovers on its next normal reload instead of waiting for a worker update.
- Preserve the existing `NetworkOnly` API/WebSocket rules, static image/font caching, and push-notification worker.

## Verification

- Focused configuration test: `node --test test/next-config.test.cjs`.
- Production web build plus generated `public/sw.js` manifest inspection.
- Existing web tests, lint/check, and browser/public endpoint acceptance.

## Production follow-up evidence

The first production cutover removed cached navigations, but an already-open,
authenticated Chrome session still reproduced the broken layout after a normal
reload. The main Next.js stylesheet parsed 1,460 rules, while
`theme-tokens.css`, `console-tokens.css`, and `console-shell.css` each parsed
zero rules. Exporting those three observed browser resources showed that every
`.css` response was actually the 8.3 KB login HTML document.

The follow-up build is accepted only when its generated `public/sw.js` contains
zero `/vendor/**/*.css` precache manifest entries, contains the vendor-style
`NetworkOnly` route, and renders the three stylesheet links with the fresh
`auth-cache-20260810` query key.

## Service Worker control-plane follow-up

The live Nginx auth gate originally protected `/sw.js` together with the
application. Once the browser session expired, a worker update check therefore
received the login redirect instead of JavaScript. That prevented the fixed
worker from reaching exactly the clients that still had the poisoned cache.

The production Nginx configuration now exposes the immutable Workbox worker
imports, the exact `/sw.js` control endpoint, and only the build/public asset
paths present in the worker precache manifest. `/sw.js` is always served with
`no-cache, no-store, must-revalidate`; application, API, upload, and socket
routes remain behind `auth_request`. Vendor access is restricted to the
precache's WASM, MJS, ONNX, and worker-JS extensions; vendor CSS remains behind
the auth gate. The repository copy and
`check:deployment-configs` test make that separation reviewable and prevent a
future broad public-path regression. Production acceptance fetches every
generated precache URL without a session and rejects redirects or HTML content.
Run it with `pnpm verify:jd-pwa-precache`.

An already controlled client can bypass the old exact-root cache once with
`/?auth-cache=20260810`. After the real login page loads, normal authentication
and the now-public worker update path complete recovery without deleting all
site data.

## Poisoned precache namespace follow-up

Making the worker and its manifest assets public fixed future fetches, but it
did not repair a browser whose existing Workbox precache already held login
HTML under immutable `/_next/static/chunks/*.js` keys. Because the manifest
URLs and revisions still matched, the replacement worker reused those entries.
React hydration then failed with `SyntaxError: Unexpected token '<'`: the shell
was visible, while buttons and message submission had no client-side behavior.

The web build now sets `workboxOptions.cacheId` to
`agent-studio-auth-recovery-20260810`, forcing a clean precache generation, and
enables `cleanupOutdatedCaches` so obsolete Workbox precaches are removed after
the replacement worker activates. The configuration test pins both recovery
properties. Production-build acceptance also requires the generated `sw.js` to
contain the new cache namespace and outdated-cache cleanup call before release.
