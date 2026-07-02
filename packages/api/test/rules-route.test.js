import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const { isLegacySkillProjectPath, readL0Prompts, loadAvailableCatsForL0, readRulesPayload } = await import(
  '../dist/routes/rules.js'
);

function findProjectRoot() {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (dir !== dirname(dir)) {
    if (existsSync(join(dir, 'pnpm-workspace.yaml'))) return dir;
    dir = dirname(dir);
  }
  return process.cwd();
}

describe('rules route data sources', () => {
  const root = findProjectRoot();

  it('shared-rules.md exists at expected path', () => {
    assert.ok(existsSync(join(root, 'agent-studio-skills', 'refs', 'shared-rules.md')));
  });

  it('SOP.md exists at expected path', () => {
    assert.ok(existsSync(join(root, 'docs', 'SOP.md')));
  });

  it('provider guide files exist', () => {
    for (const file of ['CLAUDE.md', 'AGENTS.md', 'GEMINI.md']) {
      assert.ok(existsSync(join(root, file)), `${file} should exist`);
    }
  });

  it('agent-studio-skills directory has SKILL.md files', () => {
    const skillsDir = join(root, 'agent-studio-skills');
    assert.ok(existsSync(skillsDir), 'agent-studio-skills directory should exist');
    const qualityGateSkill = join(skillsDir, 'quality-gate', 'SKILL.md');
    assert.ok(existsSync(qualityGateSkill), 'quality-gate/SKILL.md should exist');
  });

  it('rejects path traversal in skill name', () => {
    assert.ok(!/^[a-z][a-z0-9-]*$/i.test('../etc'));
    assert.ok(!/^[a-z][a-z0-9-]*$/i.test('foo/bar'));
    assert.ok(!/^[a-z][a-z0-9-]*$/i.test('.hidden'));
    assert.ok(/^[a-z][a-z0-9-]*$/i.test('quality-gate'));
    assert.ok(/^[a-z][a-z0-9-]*$/i.test('tdd'));
  });

  it('keeps projectPath skill lookup inside legacy skill roots', () => {
    const roots = ['/home/tester', '/tmp', '/workspace', '/Volumes'];
    assert.equal(isLegacySkillProjectPath('/home/tester/project', roots), true);
    assert.equal(isLegacySkillProjectPath('/tmp/project', roots), true);
    assert.equal(isLegacySkillProjectPath('/workspace/project', roots), true);
    assert.equal(isLegacySkillProjectPath('/Volumes/project', roots), true);
    assert.equal(isLegacySkillProjectPath('/opt/private-project', roots), false);
    assert.equal(isLegacySkillProjectPath('/srv/private-project', roots), false);
  });
});

describe('readL0Prompts helper (F203 Phase F)', () => {
  const root = findProjectRoot();

  it('L0 template file exists at expected path', () => {
    assert.ok(existsSync(join(root, 'assets', 'system-prompts', 'system-prompt-l0.md')));
  });

  it('returns template + per-agent compiled + customization shape', async () => {
    const fakeAgents = [
      { agentId: 'opus-47', displayName: 'Lead Architect Opus 4.7' },
      { agentId: 'codex', displayName: 'Code Reviewer GPT-5.5(codex)' },
    ];
    const compileCalls = [];
    const fakeCompile = async ({ agentId }) => {
      compileCalls.push(agentId);
      return `COMPILED-L0-FOR-${agentId}`;
    };
    const result = await readL0Prompts(root, { availableAgents: fakeAgents, compileL0: fakeCompile });

    assert.ok(result.template.content.length > 0, 'template content non-empty');
    assert.equal(result.template.path, 'assets/system-prompts/system-prompt-l0.md');
    assert.equal(result.template.exists, true);

    assert.equal(result.compiledByCat.length, 2);
    assert.equal(result.compiledByCat[0].agentId, 'opus-47');
    assert.equal(result.compiledByCat[0].displayName, 'Lead Architect Opus 4.7');
    assert.equal(result.compiledByCat[0].compiled, 'COMPILED-L0-FOR-opus-47');
    assert.equal(result.compiledByCat[0].error, null);
    assert.equal(result.compiledByCat[1].agentId, 'codex');
    assert.equal(result.compiledByCat[1].compiled, 'COMPILED-L0-FOR-codex');

    assert.deepEqual(compileCalls.sort(), ['codex', 'opus-47'], 'compile called once per agent');

    assert.equal(result.customization.templatePath, 'assets/system-prompts/system-prompt-l0.md');
    assert.equal(result.customization.compileScript, 'scripts/compile-system-prompt-l0.mjs');
    assert.match(result.customization.verifyCommand, /pnpm gate.*restart/);
  });

  it('loadAvailableCatsForL0 propagates loadAgentConfig errors instead of silent [] (cloud P2 R2)', () => {
    // Cloud round-2 P2 (PR #1717): try/catch swallowed ALL config errors →
    // malformed template/schema regression silently became 0 agents, masking
    // real config breakage. Now: only the genuinely-absent catalog is handled
    // internally by loadAgentConfig (no error to swallow there); any real
    // loader exception MUST propagate so the operator sees 5xx + clear cause.
    const fakeLoader = () => {
      throw new Error('simulated schema validation failure');
    };
    assert.throws(
      () => loadAvailableCatsForL0(fakeLoader),
      /simulated schema validation failure/,
      'loader errors must propagate, not be swallowed to []',
    );
  });

  it('loadAvailableCatsForL0 returns non-empty agents even without local .agent-studio/agent-catalog.json (cloud P1)', () => {
    // Cloud codex review P1 (PR #1717): hardcoding the catalog file path
    // silently returns [] when bootstrap-empty or file missing — skips
    // template defaults. The no-arg loadAgentConfig() runtime path merges
    // template (base) + catalog (overlay), so even with no catalog the
    // template defaults populate the agent list (KD-13 / SystemPromptBuilder).
    const isolatedRoot = join(tmpdir(), `agent-studio-rules-l0-${process.pid}-${Date.now()}`);
    const previousTemplatePath = process.env.CAT_TEMPLATE_PATH;
    mkdirSync(isolatedRoot, { recursive: true });
    cpSync(join(root, 'agent-template.json'), join(isolatedRoot, 'agent-template.json'));
    process.env.CAT_TEMPLATE_PATH = join(isolatedRoot, 'agent-template.json');
    try {
      const agents = loadAvailableCatsForL0();
      assert.ok(Array.isArray(agents), 'returns an array');
      assert.ok(agents.length > 0, `must return ≥1 agent from template defaults; got ${agents.length}`);
      assert.ok(
        agents.every((c) => typeof c.agentId === 'string' && typeof c.displayName === 'string'),
        'each entry has agentId + displayName',
      );
    } finally {
      if (previousTemplatePath === undefined) delete process.env.CAT_TEMPLATE_PATH;
      else process.env.CAT_TEMPLATE_PATH = previousTemplatePath;
      rmSync(isolatedRoot, { recursive: true, force: true });
    }
  });

  it('per-agent compile failure captured in error field, does not throw (砚砚 plan-review)', async () => {
    // read-only viewer 不该因为一个智能体 compile 失败整页 5xx；
    // error 字段非空 = compile 失败语义（前端要显示「编译失败」而非「文件不存在」）
    const fakeAgents = [
      { agentId: 'good-agent', displayName: 'Good' },
      { agentId: 'bad-agent', displayName: 'Bad' },
    ];
    const fakeCompile = async ({ agentId }) => {
      if (agentId === 'bad-agent') throw new Error('simulated compile failure');
      return `COMPILED-${agentId}`;
    };
    const result = await readL0Prompts(root, { availableAgents: fakeAgents, compileL0: fakeCompile });

    assert.equal(result.compiledByCat[0].compiled, 'COMPILED-good-agent');
    assert.equal(result.compiledByCat[0].error, null);
    assert.equal(result.compiledByCat[1].compiled, '');
    assert.match(result.compiledByCat[1].error, /simulated compile failure/);
  });
});

describe('rules consumption metadata (#749)', () => {
  const root = findProjectRoot();

  it('labels actual prompt vs reference documents in /api/rules payload', async () => {
    const result = await readRulesPayload(root, {
      availableAgents: [{ agentId: 'codex', displayName: 'Code Reviewer GPT-5.5(codex)' }],
      compileL0: async () => 'COMPILED-L0-FOR-codex',
    });

    const sharedRules = result.sharedRules.find((f) => f.path === 'agent-studio-skills/refs/shared-rules.md');
    assert.equal(sharedRules?.consumption.kind, 'actual-prompt');
    assert.match(sharedRules?.consumption.detail ?? '', /shared-rules\.md.*governance L0.*native\/fallback/);
    assert.ok(sharedRules?.consumption.consumers.includes('compile-system-prompt-l0.mjs'));
    assert.ok(sharedRules?.consumption.consumers.includes('SystemPromptBuilder'));

    const sop = result.sharedRules.find((f) => f.path === 'docs/SOP.md');
    assert.equal(sop?.consumption.kind, 'reference');
    assert.match(sop?.consumption.detail ?? '', /not injected/i);

    const l0Template = result.l0Prompts.template;
    assert.equal(l0Template.consumption.kind, 'actual-prompt');
    assert.match(l0Template.consumption.detail, /native system role/);

    const compiledCodex = result.l0Prompts.compiledByCat[0];
    assert.equal(compiledCodex.consumption.kind, 'actual-prompt');
    assert.equal(compiledCodex.compiled, 'COMPILED-L0-FOR-codex');

    const codexGuide = result.providerGuides.find((g) => g.provider === 'codex');
    assert.equal(codexGuide?.consumption.kind, 'harness-injected');
    assert.match(codexGuide?.consumption.detail ?? '', /Codex CLI/i);
  });
});
