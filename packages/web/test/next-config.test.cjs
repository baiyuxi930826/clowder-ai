const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { describe, it } = require('node:test');

const configPath = path.resolve(__dirname, '../next.config.js');
const packageJsonPath = path.resolve(__dirname, '../package.json');
const rootLayoutPath = path.resolve(__dirname, '../src/app/layout.tsx');
const ENV_KEYS = ['NEXT_PUBLIC_API_URL', 'API_SERVER_PORT', 'FRONTEND_PORT'];

function withEnv(overrides, run) {
  const snapshot = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    for (const key of ENV_KEYS) delete process.env[key];
    Object.assign(process.env, overrides);
    delete require.cache[configPath];
    return run(require(configPath));
  } finally {
    delete require.cache[configPath];
    for (const key of ENV_KEYS) {
      const value = snapshot[key];
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

function capturePwaOptions() {
  const originalLoad = Module._load;
  let captured;

  try {
    Module._load = function captureNextPwa(request, parent, isMain) {
      if (request === '@ducanh2912/next-pwa') {
        return {
          default: (options) => (config) => {
            captured = options;
            return config;
          },
        };
      }
      return originalLoad.call(this, request, parent, isMain);
    };
    delete require.cache[configPath];
    require(configPath);
  } finally {
    Module._load = originalLoad;
    delete require.cache[configPath];
  }

  return captured;
}

describe('next.config rewrites', () => {
  it('proxies /api, /socket.io, and /uploads to default API port', async () => {
    await withEnv({}, async (config) => {
      const rewrites = await config.rewrites();
      assert.deepEqual(rewrites, [
        { source: '/api/:path*', destination: 'http://localhost:3004/api/:path*' },
        { source: '/socket.io/:path*', destination: 'http://localhost:3004/socket.io/:path*' },
        { source: '/uploads/:path*', destination: 'http://localhost:3004/uploads/:path*' },
      ]);
    });
  });

  it('respects NEXT_PUBLIC_API_URL', async () => {
    await withEnv({ NEXT_PUBLIC_API_URL: 'http://myhost:9000' }, async (config) => {
      const rewrites = await config.rewrites();
      assert.equal(rewrites[0].destination, 'http://myhost:9000/api/:path*');
      assert.equal(rewrites[1].destination, 'http://myhost:9000/socket.io/:path*');
      assert.equal(rewrites[2].destination, 'http://myhost:9000/uploads/:path*');
    });
  });

  it('respects API_SERVER_PORT', async () => {
    await withEnv({ API_SERVER_PORT: '4000' }, async (config) => {
      const rewrites = await config.rewrites();
      assert.equal(rewrites[0].destination, 'http://localhost:4000/api/:path*');
    });
  });

  it('respects FRONTEND_PORT (API = frontend + 1)', async () => {
    await withEnv({ FRONTEND_PORT: '5000' }, async (config) => {
      const rewrites = await config.rewrites();
      assert.equal(rewrites[0].destination, 'http://localhost:5001/api/:path*');
    });
  });

  it('keeps next-pwa in dependencies because next.config requires it at build time', () => {
    const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));
    assert.equal(
      packageJson.dependencies?.['@ducanh2912/next-pwa'],
      '^10.2.9',
      'next.config.js requires @ducanh2912/next-pwa during next build, so it cannot live in devDependencies',
    );
    assert.equal(packageJson.devDependencies?.['@ducanh2912/next-pwa'], undefined);
  });

  it('never caches protected document navigations or the authenticated start URL', () => {
    const options = capturePwaOptions();

    assert.equal(options.cacheStartUrl, false);
    assert.equal(options.dynamicStartUrl, false);
    assert.equal(options.extendDefaultRuntimeCaching, false);

    const navigationRule = options.workboxOptions.runtimeCaching.find(
      (rule) => rule.handler === 'NetworkOnly' && typeof rule.urlPattern === 'function',
    );
    assert.ok(navigationRule, 'protected document navigations must have an explicit NetworkOnly rule');
    assert.equal(
      options.workboxOptions.runtimeCaching[0],
      navigationRule,
      'the navigation rule must run before narrower runtime cache rules',
    );
    assert.equal(navigationRule.urlPattern({ request: { mode: 'navigate' } }), true);
    assert.equal(navigationRule.urlPattern({ request: { mode: 'cors' } }), false);
  });

  it('never precaches or runtime-caches auth-gated vendor stylesheets', () => {
    const options = capturePwaOptions();

    assert.ok(
      options.publicExcludes.includes('!vendor/**/*.css'),
      'auth-gated vendor stylesheets must be excluded from the precache manifest',
    );

    const styleRule = options.workboxOptions.runtimeCaching.find(
      (rule) =>
        rule.handler === 'NetworkOnly' &&
        typeof rule.urlPattern === 'function' &&
        rule.urlPattern({
          request: { mode: 'cors', destination: 'style' },
          url: new URL('https://jd.luccc.uk/vendor/app/console-shell.css?v=workbench-2026'),
        }),
    );
    assert.ok(styleRule, 'auth-gated stylesheets must have an explicit NetworkOnly rule');
    assert.equal(
      styleRule.urlPattern({
        request: { mode: 'cors', destination: 'style' },
        url: new URL('https://jd.luccc.uk/vendor/app/console-shell.css?v=workbench-2026'),
      }),
      true,
    );
    assert.equal(
      styleRule.urlPattern({
        request: { mode: 'cors', destination: 'script' },
        url: new URL('https://jd.luccc.uk/vendor/app/console-shell.css?v=workbench-2026'),
      }),
      false,
    );
    assert.equal(
      styleRule.urlPattern({
        request: { mode: 'cors', destination: 'style' },
        url: new URL('https://jd.luccc.uk/_next/static/css/app.css'),
      }),
      false,
    );
  });

  it('uses a new precache namespace after auth HTML poisoned the legacy cache', () => {
    const options = capturePwaOptions();

    assert.equal(
      options.workboxOptions.cacheId,
      'agent-studio-auth-recovery-20260810',
      'a new cache namespace must force immutable chunks to be fetched again instead of reusing poisoned responses',
    );
    assert.equal(
      options.workboxOptions.cleanupOutdatedCaches,
      true,
      'the replacement worker should remove obsolete Workbox precache generations after activation',
    );
  });

  it('uses a fresh URL for the stylesheets poisoned by the expired-session cache', () => {
    const layoutSource = fs.readFileSync(rootLayoutPath, 'utf8');
    const freshStyleUrls = layoutSource.match(
      /\/vendor\/app\/(?:theme-tokens|console-tokens|console-shell)\.css\?v=auth-cache-20260810/g,
    );

    assert.equal(freshStyleUrls?.length, 3, 'all three poisoned stylesheet cache keys must be replaced');
    assert.doesNotMatch(layoutSource, /\/(?:theme-tokens|console-tokens|console-shell)\.css\?v=workbench-2026/);
  });
});
