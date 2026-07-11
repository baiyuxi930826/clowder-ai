// @ts-check
/**
 * F128 — normalize @<agentId> tokens in user-typed text to @<stable-handle>
 * so AgentRouter.parseAllMentions can recognise them downstream.
 *
 * Why: agents sometimes write `@agent-rcs85pvn` in `initialMessage` (carried
 * over from agent_studio_get_thread_agents output). Router only knows configured
 * mentionPatterns; raw agentId tokens aren't matched. Normalising at the
 * propose boundary aligns thread text with how the agent would have written
 * mentions in the same thread (e.g. `@砚砚`).
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { normalizeAgentIdMentionsInText } = await import('../dist/utils/agent-mention-handle.js');

// Test-only resolver simulating a populated agentRegistry. Real production uses
// `primaryMentionHandleForAgentId` which reads the live agentRegistry.
function makeResolver(map) {
  return (token) => map[token] ?? null;
}

describe('normalizeAgentIdMentionsInText (F128 propose-text normalization)', () => {
  it('replaces @agent-XXX with the agent primary stable handle', () => {
    const resolve = makeResolver({
      'agent-rcs85pvn': '@砚砚',
      'agent-g820pwcz': '@opus46',
    });
    const input = '下一棒 @agent-rcs85pvn 然后第三棒 @agent-g820pwcz';
    const out = normalizeAgentIdMentionsInText(input, resolve);
    assert.equal(out, '下一棒 @砚砚 然后第三棒 @opus46');
  });

  it('leaves @<token> unchanged when the token does not resolve', () => {
    const resolve = makeResolver({}); // empty registry → no resolution
    const input = '请 @co-creator 决定，并 @agent-unknown 跟踪';
    const out = normalizeAgentIdMentionsInText(input, resolve);
    assert.equal(out, input, 'unresolvable tokens must be passed through verbatim');
  });

  it('leaves already-stable handles (no agentId substring) unchanged', () => {
    const resolve = makeResolver({
      'agent-rcs85pvn': '@砚砚',
    });
    const input = '@砚砚 接龙下一棒';
    const out = normalizeAgentIdMentionsInText(input, resolve);
    assert.equal(out, '@砚砚 接龙下一棒', 'pre-stabilized mentions stay verbatim');
  });

  it('does not mangle email addresses or non-@ uses', () => {
    const resolve = makeResolver({ 'agent-rcs85pvn': '@砚砚' });
    const input = 'send to alice@example.com about agent-rcs85pvn (no @ prefix)';
    const out = normalizeAgentIdMentionsInText(input, resolve);
    // Plain `agent-rcs85pvn` without @ stays. email's `@example.com` is parsed
    // as a token but not in resolver → left as-is.
    assert.equal(out, input);
  });

  it('handles multi-line messages with multiple @-mentions', () => {
    const resolve = makeResolver({
      'agent-rcs85pvn': '@砚砚',
      'agent-g820pwcz': '@opus46',
    });
    const input = ['顺序:', '1. @agent-rcs85pvn', '2. @agent-g820pwcz', '3. 回到co-creator'].join('\n');
    const out = normalizeAgentIdMentionsInText(input, resolve);
    assert.equal(out, ['顺序:', '1. @砚砚', '2. @opus46', '3. 回到co-creator'].join('\n'));
  });

  it('handles repeated mention of the same agentId', () => {
    const resolve = makeResolver({ 'agent-rcs85pvn': '@砚砚' });
    const input = '@agent-rcs85pvn 接 → @agent-rcs85pvn 再接';
    const out = normalizeAgentIdMentionsInText(input, resolve);
    assert.equal(out, '@砚砚 接 → @砚砚 再接');
  });

  it('returns input unchanged when no @-mentions are present', () => {
    const resolve = makeResolver({ 'agent-rcs85pvn': '@砚砚' });
    const input = '开玩！我先起头：一帆风顺';
    const out = normalizeAgentIdMentionsInText(input, resolve);
    assert.equal(out, input);
  });
});
