import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildWorkflowCapabilityProfile,
  summarizeWorkflowCapabilityProfile,
} from '../dist/domains/workflow-capabilities/profile.js';

describe('workflow capability profile', () => {
  it('covers the AI workflow signals promised in the public README', () => {
    const profile = buildWorkflowCapabilityProfile();
    const ids = new Set(profile.capabilities.map((capability) => capability.id));

    for (const requiredId of [
      'multi-agent-routing',
      'model-runtime-integration',
      'sse-normalizing-proxy',
      'memory-recall-evaluation',
      'workflow-telemetry',
      'guarded-review-gates',
      'workspace-delivery-loop',
    ]) {
      assert.equal(ids.has(requiredId), true, `${requiredId} should be present`);
    }

    const capabilitySignals = profile.capabilities.flatMap((capability) => capability.capabilitySignals);
    for (const requiredSignal of ['SSE streaming', 'RAG evaluation', 'Guardrails', 'HITL']) {
      assert.equal(capabilitySignals.includes(requiredSignal), true, `${requiredSignal} should be represented`);
    }
  });

  it('keeps every capability evidence-backed and public-safe', () => {
    const profile = buildWorkflowCapabilityProfile();
    const forbiddenPathPattern = /(?:^|[/\\])(?:\.env|secrets?|credentials?|tokens?)(?:[/\\.]|$)/i;

    for (const capability of profile.capabilities) {
      assert.ok(capability.evidencePaths.length > 0, `${capability.id} should have evidence paths`);
      assert.ok(capability.implementation.length >= 40, `${capability.id} should explain implementation`);
      for (const evidencePath of capability.evidencePaths) {
        assert.equal(forbiddenPathPattern.test(evidencePath), false, `${evidencePath} should not expose secrets`);
      }
    }
  });

  it('summarizes category coverage deterministically', () => {
    const profile = buildWorkflowCapabilityProfile();
    const summary = summarizeWorkflowCapabilityProfile(profile);

    assert.equal(summary.capabilityCount, profile.capabilities.length);
    assert.equal(summary.categories.model_integration, 2);
    assert.equal(summary.categories.agent_orchestration, 1);
    assert.equal(summary.categories.knowledge_retrieval, 1);
    assert.equal(summary.categories.observability, 1);
    assert.equal(summary.categories.governance, 1);
    assert.equal(summary.categories.delivery, 1);
    assert.ok(summary.evidencePathCount >= profile.capabilities.length);
  });
});
