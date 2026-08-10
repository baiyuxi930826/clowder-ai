const origin = new URL(process.argv[2] ?? 'https://jd.luccc.uk');
if (!['http:', 'https:'].includes(origin.protocol)) {
  throw new Error(`unsupported origin protocol: ${origin.protocol}`);
}

const headers = {
  'cache-control': 'no-cache',
  'user-agent': 'ClowderAI-PWA-Acceptance/20260810',
};

const swUrl = new URL(`/sw.js?precache-verify=${Date.now()}`, origin);
const swResponse = await fetch(swUrl, { headers, redirect: 'manual' });
if (swResponse.status !== 200) {
  throw new Error(`service worker returned ${swResponse.status}`);
}

const sw = await swResponse.text();
const paths = [...new Set([...sw.matchAll(/url:"([^"]+)"/g)].map((match) => match[1]))];
if (paths.length === 0) {
  throw new Error('service worker contains no precache URLs');
}

const failures = [];
let nextIndex = 0;

async function verifyNext() {
  while (nextIndex < paths.length) {
    const path = paths[nextIndex];
    nextIndex += 1;

    try {
      const response = await fetch(new URL(path, origin), { headers, redirect: 'manual' });
      const contentType = response.headers.get('content-type') ?? '';
      await response.body?.cancel();
      if (response.status !== 200 || contentType.startsWith('text/html')) {
        failures.push({ path, status: response.status, contentType });
      }
    } catch (error) {
      failures.push({ path, error: error instanceof Error ? error.message : String(error) });
    }
  }
}

await Promise.all(Array.from({ length: Math.min(16, paths.length) }, () => verifyNext()));

const rootResponse = await fetch(new URL('/', origin), { headers, redirect: 'manual' });
await rootResponse.body?.cancel();
const rootLocation = rootResponse.headers.get('location') ?? '';
if (rootResponse.status !== 302 || !rootLocation.includes('/login')) {
  failures.push({ path: '/', status: rootResponse.status, location: rootLocation });
}

console.log(
  JSON.stringify(
    {
      origin: origin.origin,
      precacheUrls: paths.length,
      failures,
      unauthenticatedRoot: { status: rootResponse.status, location: rootLocation },
    },
    null,
    2,
  ),
);

if (failures.length > 0) process.exitCode = 1;
