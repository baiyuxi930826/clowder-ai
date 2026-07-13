import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('a2a handoff labels', () => {
  it('disambiguates agents that share the same role display name', async () => {
    const { formatA2AHandoffAgentLabel } = await import(
      '../dist/domains/agents/services/agents/routing/a2a-handoff-label.js'
    );

    assert.equal(
      formatA2AHandoffAgentLabel('opus-47', { displayName: 'Ethan', variantLabel: 'Opus 4.7' }),
      'Ethan(Opus 4.7)',
    );
    assert.equal(formatA2AHandoffAgentLabel('opus', { displayName: 'Ethan' }), 'Ethan(opus)');
    assert.equal(
      formatA2AHandoffAgentLabel('codex', { displayName: 'Owen', variantLabel: 'GPT-5.4' }),
      'Owen(GPT-5.4)',
    );
  });

  it('falls back to the stable agent id when config is unavailable', async () => {
    const { formatA2AHandoffAgentLabel } = await import(
      '../dist/domains/agents/services/agents/routing/a2a-handoff-label.js'
    );

    assert.equal(formatA2AHandoffAgentLabel('unknown-agent'), 'unknown-agent');
  });
});
