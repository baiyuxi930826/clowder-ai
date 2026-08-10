import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const configUrl = new URL('./jd-luccc.conf', import.meta.url);
const source = readFileSync(configUrl, 'utf8');

function locationBlock(header) {
  const start = source.indexOf(header);
  assert.notEqual(start, -1, `missing nginx location: ${header}`);

  const open = source.indexOf('{', start);
  assert.notEqual(open, -1, `missing opening brace for: ${header}`);

  let depth = 0;
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }

  assert.fail(`missing closing brace for: ${header}`);
}

test('service worker control files remain public after auth expiry', () => {
  const serviceWorker = locationBlock('location = /sw.js');
  assert.doesNotMatch(serviceWorker, /auth_request/);
  assert.match(serviceWorker, /proxy_pass http:\/\/127\.0\.0\.1:3003;/);
  assert.match(serviceWorker, /Cache-Control "no-cache, no-store, must-revalidate" always;/);
  assert.match(serviceWorker, /Service-Worker-Allowed "\/" always;/);

  const workerImports = locationBlock(String.raw`location ~ ^/(?:workbox|worker)-[A-Za-z0-9_-]+\.js$`);
  assert.doesNotMatch(workerImports, /auth_request/);
  assert.match(workerImports, /proxy_pass http:\/\/127\.0\.0\.1:3003;/);
  assert.match(workerImports, /Cache-Control "public, max-age=31536000, immutable" always;/);
});

test('service worker precache assets remain public after auth expiry', () => {
  const nextStatic = locationBlock('location ^~ /_next/static/');
  assert.doesNotMatch(nextStatic, /auth_request/);
  assert.match(nextStatic, /proxy_pass http:\/\/127\.0\.0\.1:3003;/);

  const publicAssets = locationBlock('location ~ ^/(?:avatars|concierge|icons|images)/');
  assert.doesNotMatch(publicAssets, /auth_request/);
  assert.match(publicAssets, /proxy_pass http:\/\/127\.0\.0\.1:3003;/);

  const vendorAssets = locationBlock(
    String.raw`location ~ ^/vendor/(?:esbuild/[^/]+\.wasm|onnxruntime/[^/]+\.(?:mjs|wasm)|vad/[^/]+\.(?:js|onnx))$`,
  );
  assert.doesNotMatch(vendorAssets, /auth_request/);
  assert.match(vendorAssets, /proxy_pass http:\/\/127\.0\.0\.1:3003;/);
  assert.doesNotMatch(vendorAssets, /css/);

  const manifest = locationBlock('location = /manifest.json');
  assert.doesNotMatch(manifest, /auth_request/);
  assert.match(manifest, /proxy_pass http:\/\/127\.0\.0\.1:3003;/);
});

test('application and data routes remain auth gated', () => {
  for (const header of ['location /socket.io/', 'location /api/', 'location /uploads/', 'location / {']) {
    const block = locationBlock(header);
    assert.match(block, /auth_request \/_auth;/, `${header} must keep the auth gate`);
    assert.match(block, /error_page 401 = @login_redirect;/);
  }
});
