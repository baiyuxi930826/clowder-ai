import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const { resolveAgentGitAuthorName, buildAgentGitIdentityEnv, prettifyModel } = await import(
  '../dist/config/agent-git-identity.js'
);

describe('prettifyModel', () => {
  it('compacts Claude model strings (drops vendor prefix, dash→dot version)', () => {
    assert.equal(prettifyModel('claude-opus-4-8'), 'Opus-4.8');
    assert.equal(prettifyModel('claude-sonnet-4-6'), 'Sonnet-4.6');
  });

  it('drops the YYYYMMDD date suffix', () => {
    assert.equal(prettifyModel('claude-opus-4-5-20251101'), 'Opus-4.5');
  });

  it('upper-cases known acronym families', () => {
    assert.equal(prettifyModel('gpt-5.4'), 'GPT-5.4');
    assert.equal(prettifyModel('gpt-5.3-codex'), 'GPT-5.3-codex');
    assert.equal(prettifyModel('z-ai/glm-4.7'), 'GLM-4.7');
  });

  it('strips provider/namespace path prefixes', () => {
    assert.equal(prettifyModel('anthropic/claude-opus-4-6'), 'Opus-4.6');
  });

  it('title-cases other families and keeps trailing tags', () => {
    assert.equal(prettifyModel('gemini-3.1-pro-preview'), 'Gemini-3.1-pro-preview');
  });
});

describe('resolveAgentGitAuthorName', () => {
  it('combines English role (PascalCase) with the REAL model from getAgentModel', () => {
    // model arg is what getAgentModel(agentId) returns at runtime — NOT the agentId, NOT a stale catalog copy
    assert.equal(
      resolveAgentGitAuthorName('opus', 'architecture-development', 'claude-opus-4-8'),
      'ArchitectureDevelopment-Opus-4.8',
    );
    assert.equal(
      resolveAgentGitAuthorName('codex', 'code-review', 'gpt-5.4'),
      'CodeReview-GPT-5.4',
    );
  });

  it('PascalCases kebab-case multi-word roles', () => {
    assert.equal(resolveAgentGitAuthorName('gpt52', 'code-reviewer', 'gpt-5.4'), 'CodeReviewer-GPT-5.4');
    assert.equal(
      resolveAgentGitAuthorName('opencode', 'tooling-engineer', 'anthropic/claude-opus-4-6'),
      'ToolingEngineer-Opus-4.6',
    );
    assert.equal(resolveAgentGitAuthorName('dare', 'runtime-engineer', 'z-ai/glm-4.7'), 'RuntimeEngineer-GLM-4.7');
  });

  it('overrides the opus-47 dirty family (catalog family === own agentId) back to architecture-development', () => {
    assert.equal(
      resolveAgentGitAuthorName('opus-47', 'opus-47', 'claude-opus-4-7'),
      'ArchitectureDevelopment-Opus-4.7',
    );
  });

  it('falls back to the agentId when model is missing (still prefixed by role)', () => {
    assert.equal(resolveAgentGitAuthorName('opus-45', 'lead-architect', undefined), 'LeadArchitect-opus-45');
    assert.equal(resolveAgentGitAuthorName('opus-45', 'lead-architect', ''), 'LeadArchitect-opus-45');
  });

  it('returns the model alone when role is unknown', () => {
    assert.equal(resolveAgentGitAuthorName('mystery', undefined, 'gpt-5.4'), 'GPT-5.4');
  });

  it('sanitizes characters that would corrupt a git author name', () => {
    // < > break the "Name <email>" author format; \n breaks the commit header line
    assert.equal(resolveAgentGitAuthorName('ev<il>\n', undefined, undefined), 'evil');
  });

  it('preserves valid git-author chars incl. model tags like [1m] and the dash separator (砚砚 P2)', () => {
    // git author names legally hold [ ] and - ; must NOT mangle claude-opus-4-6[1m] → 4.61m
    assert.equal(
      resolveAgentGitAuthorName('opus-45', 'lead-architect', 'claude-opus-4-6[1m]'),
      'LeadArchitect-Opus-4.6[1m]',
    );
  });

  it('de-dups provider-named roles against the model label (砚砚 P1, runtime roster)', () => {
    // runtime roster has provider-named roles that are NOT agent-role slugs; drop the
    // redundant prefix instead of "Qwen-Qwen..." / "Deepseek-Deepseek..."
    assert.equal(resolveAgentGitAuthorName('qwen', 'qwen', 'qwen3.6-max-preview'), 'Qwen3.6-max-preview');
    assert.equal(resolveAgentGitAuthorName('deepseek', 'deepseek', 'deepseek-v4-pro'), 'Deepseek-v4-pro');
    // a provider role that does NOT collide with the model family stays as a prefix
    assert.equal(resolveAgentGitAuthorName('kimi', 'moonshot', 'kimi-k2.6'), 'Moonshot-Kimi-k2.6');
    assert.equal(resolveAgentGitAuthorName('opencode-china', 'opencode-china', 'glm-5.1'), 'OpencodeChina-GLM-5.1');
  });
});

describe('buildAgentGitIdentityEnv', () => {
  it('sets GIT_AUTHOR_NAME and GIT_COMMITTER_NAME to the resolved per-agent name', () => {
    const env = buildAgentGitIdentityEnv('opus', 'architecture-development', 'claude-opus-4-8');
    assert.deepEqual(env, {
      GIT_AUTHOR_NAME: 'ArchitectureDevelopment-Opus-4.8',
      GIT_COMMITTER_NAME: 'ArchitectureDevelopment-Opus-4.8',
    });
  });

  it('does NOT set any email var — email is inherited from git config (baiyuxi930826) by design', () => {
    const env = buildAgentGitIdentityEnv('codex', 'code-review', 'gpt-5.4');
    assert.equal('GIT_AUTHOR_EMAIL' in env, false);
    assert.equal('GIT_COMMITTER_EMAIL' in env, false);
  });
});
