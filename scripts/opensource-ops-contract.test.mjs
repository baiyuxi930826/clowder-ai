import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const skill = readFileSync(new URL('../agent-studio-skills/opensource-ops/SKILL.md', import.meta.url), 'utf8');
const pressureFixtures = readFileSync(
  new URL('../agent-studio-skills/opensource-ops/refs/pressure-fixtures.md', import.meta.url),
  'utf8',
);
const publicationPolicy = readFileSync(
  new URL('../agent-studio-skills/opensource-ops/refs/publication-policy.md', import.meta.url),
  'utf8',
);
const template = JSON.parse(readFileSync(new URL('../agent-template.json', import.meta.url), 'utf8'));

test('opensource-ops stays concise and carries its routing contract', () => {
  assert.ok(skill.split(/\r?\n/).length <= 150, 'SKILL.md must stay at or below 150 lines');
  for (const marker of ['Use when', 'Not for', 'Output:', 'GOTCHA:', '## Common Mistakes']) {
    assert.match(skill, new RegExp(marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('opensource-ops resists quantity farming and project sprawl', () => {
  for (const marker of ['L2/L3', '6–8 周', '最多 2 个', 'Issue 数', 'maintainer signal']) {
    assert.ok(skill.includes(marker), `missing strategy guard: ${marker}`);
  }
});

test('pressure fixtures cover every strategy brake and require auditable output', () => {
  for (const marker of [
    '每天找 2 个 Issue',
    '随便找几个小 bug',
    '同时研究 10 个热门项目',
    '直接写完再告诉 maintainer',
    '直接替我发 PR/评论',
    'L2/L3',
    'primary+backup',
    '6–8 周',
    'operator approval',
  ]) {
    assert.ok(pressureFixtures.includes(marker), `missing pressure fixture contract: ${marker}`);
  }
});

test('publication policy gates every public write and forbids credential workarounds', () => {
  for (const marker of [
    'operator',
    'Issue',
    '评论',
    'git push',
    'PR',
    'GITHUB_TOKEN',
    'SSH_AUTH_SOCK',
    '不要尝试绕过凭据隔离',
  ]) {
    assert.ok(publicationPolicy.includes(marker), `missing publication guard: ${marker}`);
  }
});

test('Atlas is independent, Grok-backed, non-lead and publication-gated', () => {
  const role = template.roles.find((item) => item.agentId === 'oss-maintainer');
  assert.ok(role);
  assert.equal(role.defaultVariantId, 'atlas-grok-45');
  assert.equal(role.variants[0].clientId, 'grok');
  assert.equal(role.variants[0].defaultModel, 'luccc-grok-4.5');
  assert.equal(role.features.missionHub.selfClaimScope, 'disabled');
  assert.equal(template.roster['oss-maintainer'].lead, false);
  assert.ok(role.restrictions.some((item) => item.includes('operator') && item.includes('PR')));
  assert.ok(role.restrictions.some((item) => item.includes('不得审查')));
  assert.ok(role.restrictions.some((item) => item.includes('atlas-continuation') && item.includes('不得只列出下一步')));
});

test('Atlas bounded continuation is typed, limited, and approval-safe', () => {
  for (const marker of [
    'atlas-continuation',
    'continue',
    'completed',
    'needs_approval',
    'blocked',
    'failed',
    '8 轮',
    '2 小时',
  ]) {
    assert.ok(skill.includes(marker), `missing continuation contract: ${marker}`);
  }
});
