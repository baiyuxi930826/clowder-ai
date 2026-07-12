import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('./server.mjs', import.meta.url), 'utf8');

test('login template preserves the authentication contract', () => {
  assert.match(source, /<form method="post" action="\/_login">/);
  assert.match(source, /name="username"/);
  assert.match(source, /name="password"/);
  assert.match(source, /name="rd"/);
  assert.match(source, /HTPASSWD_PATH/);
  assert.match(source, /COOKIE_NAME/);
  assert.match(source, /verifyPassword/);
  assert.match(source, /safeRedirect/);
});

test('login template uses the mission-console visual shell', () => {
  assert.match(source, /class="mission-gate"/);
  assert.match(source, /--surface-mist:/);
  assert.match(source, /Baiyuxi Agent Studio/);
});
