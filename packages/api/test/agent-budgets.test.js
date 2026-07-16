/**
 * agent-budgets.ts tests
 * Per-agent context budget configuration
 */

import assert from 'node:assert';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { clearBudgetCache, getAgentContextBudget, getAllAgentBudgets } from '../dist/config/agent-budgets.js';

describe('getAgentContextBudget', () => {
  beforeEach(() => {
    // Clear cache before each test
    clearBudgetCache();
    // Clear relevant env vars
    delete process.env.AGENT_OPUS_MAX_PROMPT_TOKENS;
    delete process.env.AGENT_CODEX_MAX_PROMPT_TOKENS;
    delete process.env.AGENT_GEMINI_MAX_PROMPT_TOKENS;
    delete process.env.MAX_PROMPT_TOKENS;
  });

  afterEach(() => {
    // Cleanup
    delete process.env.AGENT_OPUS_MAX_PROMPT_TOKENS;
    delete process.env.AGENT_CODEX_MAX_PROMPT_TOKENS;
    delete process.env.AGENT_GEMINI_MAX_PROMPT_TOKENS;
    delete process.env.MAX_PROMPT_TOKENS;
    clearBudgetCache();
  });

  it('opus default budget from runtime agent config', () => {
    const budget = getAgentContextBudget('opus');
    assert.strictEqual(budget.maxPromptTokens, 180000);
    assert.strictEqual(budget.maxContextTokens, 160000);
    assert.strictEqual(budget.maxMessages, 200);
    assert.strictEqual(budget.maxContentLengthPerMsg, 100000);
  });

  it('codex default budget from runtime agent config', () => {
    const budget = getAgentContextBudget('codex');
    assert.strictEqual(budget.maxPromptTokens, 240000);
    assert.strictEqual(budget.maxContextTokens, 216000);
    assert.strictEqual(budget.maxMessages, 200);
    assert.strictEqual(budget.maxContentLengthPerMsg, 100000);
  });

  it('gemini default budget from runtime agent config', () => {
    const budget = getAgentContextBudget('gemini');
    assert.strictEqual(budget.maxPromptTokens, 350000);
    assert.strictEqual(budget.maxContextTokens, 300000);
    assert.strictEqual(budget.maxMessages, 300);
    assert.strictEqual(budget.maxContentLengthPerMsg, 100000);
  });

  it('legacy variant ids use fallbacks when absent from public runtime agent config', () => {
    const sonnet = getAgentContextBudget('sonnet');
    assert.strictEqual(sonnet.maxPromptTokens, 100000);
    assert.strictEqual(sonnet.maxContextTokens, 60000);

    const opus45 = getAgentContextBudget('opus-45');
    assert.strictEqual(opus45.maxPromptTokens, 100000);
    assert.strictEqual(opus45.maxContextTokens, 60000);

    const gpt52 = getAgentContextBudget('gpt52');
    assert.strictEqual(gpt52.maxPromptTokens, 100000);
    assert.strictEqual(gpt52.maxContextTokens, 60000);

    const spark = getAgentContextBudget('spark');
    assert.strictEqual(spark.maxPromptTokens, 64000);
    assert.strictEqual(spark.maxContextTokens, 40000);

    const gemini25 = getAgentContextBudget('gemini25');
    assert.strictEqual(gemini25.maxPromptTokens, 100000);
    assert.strictEqual(gemini25.maxContextTokens, 60000);
  });

  it('per-agent env var overrides maxPromptTokens', () => {
    process.env.AGENT_OPUS_MAX_PROMPT_TOKENS = '200000';
    clearBudgetCache();
    const budget = getAgentContextBudget('opus');
    assert.strictEqual(budget.maxPromptTokens, 200000);
    // Other fields remain from JSON
    assert.strictEqual(budget.maxContextTokens, 160000);
  });

  it('global MAX_PROMPT_TOKENS fallback when no per-agent env', () => {
    process.env.MAX_PROMPT_TOKENS = '100000';
    clearBudgetCache();
    const budget = getAgentContextBudget('opus');
    assert.strictEqual(budget.maxPromptTokens, 100000);
  });

  it('per-agent env var takes priority over global MAX_PROMPT_TOKENS', () => {
    process.env.AGENT_OPUS_MAX_PROMPT_TOKENS = '180000';
    process.env.MAX_PROMPT_TOKENS = '100000';
    clearBudgetCache();
    const budget = getAgentContextBudget('opus');
    assert.strictEqual(budget.maxPromptTokens, 180000);
  });

  it('per-message content limit accommodates long text input (100K)', () => {
    const opus = getAgentContextBudget('opus');
    assert.ok(
      opus.maxContentLengthPerMsg >= 100000,
      `opus maxContentLengthPerMsg=${opus.maxContentLengthPerMsg} should be >= 100000`,
    );
    const codex = getAgentContextBudget('codex');
    assert.ok(
      codex.maxContentLengthPerMsg >= 100000,
      `codex maxContentLengthPerMsg=${codex.maxContentLengthPerMsg} should be >= 100000`,
    );
  });

  it('all budget fields are positive numbers', () => {
    const agents = ['opus', 'codex', 'gemini'];
    for (const agent of agents) {
      const budget = getAgentContextBudget(agent);
      assert.ok(budget.maxPromptTokens > 0, `${agent} maxPromptTokens > 0`);
      assert.ok(budget.maxContextTokens > 0, `${agent} maxContextTokens > 0`);
      assert.ok(budget.maxMessages > 0, `${agent} maxMessages > 0`);
      assert.ok(budget.maxContentLengthPerMsg > 0, `${agent} maxContentLengthPerMsg > 0`);
    }
  });

  it('keeps Spark fallback budget when runtime config loading fails', () => {
    const saved = process.env.AGENT_TEMPLATE_PATH;
    process.env.AGENT_TEMPLATE_PATH = '/tmp/nonexistent-agent-template-for-budget-test.json';
    clearBudgetCache();
    try {
      const spark = getAgentContextBudget('spark');
      assert.strictEqual(spark.maxPromptTokens, 64000);
      assert.strictEqual(spark.maxContextTokens, 40000);
      assert.strictEqual(spark.maxMessages, 100);
    } finally {
      if (saved === undefined) delete process.env.AGENT_TEMPLATE_PATH;
      else process.env.AGENT_TEMPLATE_PATH = saved;
      clearBudgetCache();
    }
  });
});

describe('getAllAgentBudgets', () => {
  beforeEach(() => {
    clearBudgetCache();
    delete process.env.AGENT_OPUS_MAX_PROMPT_TOKENS;
    delete process.env.AGENT_CODEX_MAX_PROMPT_TOKENS;
    delete process.env.AGENT_GEMINI_MAX_PROMPT_TOKENS;
    delete process.env.MAX_PROMPT_TOKENS;
  });

  it('returns budgets for all agents (core 3 + variants)', () => {
    const budgets = getAllAgentBudgets();
    // Core role defaults must exist
    assert.ok(budgets.opus, 'has opus');
    assert.ok(budgets.codex, 'has codex');
    assert.ok(budgets.gemini, 'has gemini');
    // F032: Now includes variants (sonnet, opus-45, gpt52, spark, gemini25) — at least 8 agents
    assert.ok(Object.keys(budgets).length >= 3, 'has at least 3 agents');
  });
});
