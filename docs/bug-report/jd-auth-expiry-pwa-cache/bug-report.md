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
- Preserve the existing `NetworkOnly` API/WebSocket rules, static image/font caching, and push-notification worker.

## Verification

- Focused configuration test: `node --test test/next-config.test.cjs`.
- Production web build plus generated `public/sw.js` manifest inspection.
- Existing web tests, lint/check, and browser/public endpoint acceptance.
