/**
 * #910 Invariant guard: connector gateway bootstrap MUST NOT hardcode a
 * legacy agentId like `'opus'` for `defaultAgentId`. It must source the default
 * from `getDefaultAgentId()` (agent-config-loader), so production runtime
 * catalogs (where `'opus'` does not exist) don't fail with
 * `Unknown agent ID: opus` on no-mention IM messages.
 *
 * Bug report: https://github.com/baiyuxi930826/baiyuxi-agent-studio/issues/910
 * Root cause:
 *   packages/api/src/index.ts: `defaultAgentId: 'opus' as AgentId,`
 *   - parseMentions falls back to this when no @mention matches
 *   - ConnectorInvokeTrigger → routeExecution → service map lookup
 *   - With runtime catalog mapped to `agent-*` IDs, 'opus' is invalid
 *
 * This invariant test is the regression guard: future edits cannot
 * silently re-introduce a hardcoded role/variant id without flipping
 * this assertion red.
 */
import './helpers/setup-agent-registry.js';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const INDEX_TS_PATH = resolve(__dirname, '../src/index.ts');

describe('#910: connector gateway bootstrap default agentId invariant', () => {
  it("packages/api/src/index.ts does NOT hardcode `defaultAgentId: 'opus'`", () => {
    const source = readFileSync(INDEX_TS_PATH, 'utf8');

    // Reject the exact pattern that produces the bug.
    // Tolerates whitespace, allows the type assertion `as AgentId`.
    const hardcodedPattern = /defaultAgentId\s*:\s*['"]opus['"](\s+as\s+AgentId)?/;
    const match = source.match(hardcodedPattern);

    assert.equal(
      match,
      null,
      `index.ts must not hardcode defaultAgentId to 'opus'. ` +
        `Production runtime catalogs use agent-* ids and break with 'Unknown agent ID: opus' ` +
        `on no-mention IM messages. Found: ${match?.[0]}. ` +
        `Use getDefaultAgentId() from agent-config-loader instead.`,
    );
  });

  it('packages/api/src/index.ts uses getDefaultAgentId() for connector gateway defaultAgentId', async () => {
    const source = readFileSync(INDEX_TS_PATH, 'utf8');

    // Positive assertion: the connectorGatewayOptions block must reference
    // getDefaultAgentId(). We search the whole file because the import + the
    // call site live on different lines.
    assert.match(source, /\bgetDefaultAgentId\b/, 'index.ts must import getDefaultAgentId from agent-config-loader');

    // Every `defaultAgentId` site (value form OR `get defaultAgentId()` form OR
    // function-reference form `defaultAgentId: getDefaultAgentId`) must resolve
    // through agent-config-loader. Cloud-P1 fix made the production site a
    // function reference (not a call) so ConnectorRouter can lazy-resolve
    // per-message and runtime PUT /api/config/default-agent propagates.
    const valueLines = source.match(/^.*\bdefaultAgentId\s*:.*$/gm) ?? [];
    const getterIndex = source.search(/^\s*get\s+defaultAgentId\s*\(/m);
    const getterBlock = getterIndex >= 0 ? source.slice(getterIndex, source.indexOf('}', getterIndex) + 1) : '';
    for (const line of valueLines) {
      assert.match(
        line,
        /\bgetDefaultAgentId\b/,
        `Every defaultAgentId assignment in index.ts must reference getDefaultAgentId. Offending line: ${line.trim()}`,
      );
    }
    if (getterBlock) {
      assert.match(getterBlock, /\bgetDefaultAgentId\b/, 'The `get defaultAgentId()` body must use getDefaultAgentId.');
    }
  });
});
