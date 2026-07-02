import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('a2a handoff labels', () => {
  it('disambiguates agents that share the same role display name', async () => {
    const { formatA2AHandoffCatLabel } = await import(
      '../dist/domains/agents/services/agents/routing/a2a-handoff-label.js'
    );

    assert.equal(
      formatA2AHandoffCatLabel('opus-47', { displayName: 'Lead Architect', variantLabel: 'Opus 4.7' }),
      'Lead Architect(Opus 4.7)',
    );
    assert.equal(formatA2AHandoffCatLabel('opus', { displayName: 'Lead Architect' }), 'Lead Architect(opus)');
    assert.equal(
      formatA2AHandoffCatLabel('gpt52', { displayName: 'Code Reviewer', variantLabel: 'GPT-5.4' }),
      'Code Reviewer(GPT-5.4)',
    );
  });

  it('falls back to the stable agent id when config is unavailable', async () => {
    const { formatA2AHandoffCatLabel } = await import(
      '../dist/domains/agents/services/agents/routing/a2a-handoff-label.js'
    );

    assert.equal(formatA2AHandoffCatLabel('unknown-agent'), 'unknown-agent');
  });
});
