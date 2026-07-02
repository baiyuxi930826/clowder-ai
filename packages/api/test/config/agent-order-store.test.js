import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { loadAgentOrder, saveAgentOrder } from '../../dist/config/agent-order-store.js';

describe('agent-order-store', () => {
  /** @type {string} */
  let projectRoot;

  beforeEach(async () => {
    projectRoot = await mkdtemp(join(tmpdir(), 'agent-order-'));
  });
  afterEach(async () => {
    await rm(projectRoot, { recursive: true, force: true });
  });

  test('loadAgentOrder returns [] when preferences file does not exist', () => {
    assert.deepEqual(loadAgentOrder(projectRoot), []);
  });

  test('saveAgentOrder then loadAgentOrder roundtrips', () => {
    saveAgentOrder(projectRoot, ['opus-47', 'gpt52', 'gemini', 'opus']);
    assert.deepEqual(loadAgentOrder(projectRoot), ['opus-47', 'gpt52', 'gemini', 'opus']);
  });

  test('saveAgentOrder preserves other user-preferences fields', async () => {
    await mkdir(join(projectRoot, '.agent-studio'), { recursive: true });
    await writeFile(
      join(projectRoot, '.agent-studio', 'user-preferences.json'),
      JSON.stringify({ agentOrder: [], futureField: 'keep-me' }),
      'utf-8',
    );
    saveAgentOrder(projectRoot, ['opus']);
    const raw = JSON.parse(await readFile(join(projectRoot, '.agent-studio', 'user-preferences.json'), 'utf-8'));
    assert.equal(raw.futureField, 'keep-me');
    assert.deepEqual(raw.agentOrder, ['opus']);
  });

  test('loadAgentOrder ignores non-string entries', async () => {
    await mkdir(join(projectRoot, '.agent-studio'), { recursive: true });
    await writeFile(
      join(projectRoot, '.agent-studio', 'user-preferences.json'),
      JSON.stringify({ agentOrder: ['opus', 42, null, 'codex'] }),
      'utf-8',
    );
    assert.deepEqual(loadAgentOrder(projectRoot), ['opus', 'codex']);
  });

  test('loadAgentOrder returns [] when file contains invalid JSON', async () => {
    await mkdir(join(projectRoot, '.agent-studio'), { recursive: true });
    await writeFile(join(projectRoot, '.agent-studio', 'user-preferences.json'), 'not json at all', 'utf-8');
    assert.deepEqual(loadAgentOrder(projectRoot), []);
  });
});
