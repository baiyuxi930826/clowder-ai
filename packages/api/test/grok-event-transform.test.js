import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createGrokStreamState,
  flushGrokThinking,
  transformGrokEvent,
} from '../dist/domains/agents/services/agents/providers/grok-event-transform.js';

test('buffers token-level thought chunks and flushes one bounded thinking event', () => {
  const state = createGrokStreamState();

  assert.equal(transformGrokEvent({ type: 'thought', data: 'first ' }, 'oss-maintainer', state), null);
  assert.equal(transformGrokEvent({ type: 'thought', data: 'idea' }, 'oss-maintainer', state), null);

  const thinking = flushGrokThinking('oss-maintainer', state);
  assert.equal(thinking?.type, 'system_info');
  assert.deepEqual(JSON.parse(thinking.content), {
    type: 'thinking',
    agentId: 'oss-maintainer',
    text: 'first idea',
    truncated: false,
  });
  assert.equal(flushGrokThinking('oss-maintainer', state), null);
});

test('maps text chunks with append semantics', () => {
  const state = createGrokStreamState();
  const event = transformGrokEvent({ type: 'text', data: 'Forge' }, 'oss-maintainer', state);

  assert.equal(event?.type, 'text');
  assert.equal(event?.content, 'Forge');
  assert.equal(event?.textMode, 'append');
  assert.equal(state.sawText, true);
});

test('maps EndTurn end event to session_init and records semantic completion', () => {
  const state = createGrokStreamState();
  const result = transformGrokEvent(
    { type: 'end', stopReason: 'EndTurn', sessionId: 'grok-session-1', requestId: 'request-1' },
    'oss-maintainer',
    state,
  );

  assert.ok(Array.isArray(result));
  assert.equal(result.length, 1);
  assert.equal(result[0].type, 'session_init');
  assert.equal(result[0].sessionId, 'grok-session-1');
  assert.equal(state.sawEnd, true);
  assert.equal(state.stopReason, 'EndTurn');
});

test('fails closed for non-success stop reasons', () => {
  const state = createGrokStreamState();
  const result = transformGrokEvent(
    { type: 'end', stopReason: 'Cancelled', sessionId: 'grok-session-2' },
    'oss-maintainer',
    state,
  );

  assert.ok(Array.isArray(result));
  assert.equal(result[0].type, 'session_init');
  assert.equal(result[1].type, 'error');
  assert.match(result[1].error, /Cancelled/);
  assert.equal(state.hadTerminalError, true);
});

test('records max_turns_reached and error events without treating them as success', () => {
  const state = createGrokStreamState();
  const maxTurns = transformGrokEvent({ type: 'max_turns_reached' }, 'oss-maintainer', state);
  assert.equal(maxTurns?.type, 'system_info');
  assert.equal(state.pendingFailureReason, 'max_turns_reached');

  const error = transformGrokEvent({ type: 'error', message: 'upstream unavailable' }, 'oss-maintainer', state);
  assert.equal(error?.type, 'error');
  assert.match(error?.error, /upstream unavailable/);
  assert.equal(state.hadTerminalError, true);
});

test('ignores malformed and unknown events', () => {
  const state = createGrokStreamState();
  assert.equal(transformGrokEvent(null, 'oss-maintainer', state), null);
  assert.equal(transformGrokEvent({ type: 'future_event', data: 'x' }, 'oss-maintainer', state), null);
  assert.equal(transformGrokEvent({ type: 'text', data: 42 }, 'oss-maintainer', state), null);
});
