import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  ATLAS_AGENT_ID,
  type AtlasContinuationController,
} from '../domains/agents/services/agents/continuation/AtlasContinuationController.js';
import type { InvocationRegistry } from '../domains/agents/services/agents/invocation/InvocationRegistry.js';
import { createModuleLogger } from '../infrastructure/logger.js';
import { requireCallbackAuth } from './callback-auth-prehandler.js';
import { deriveCallbackActor } from './callback-scope-helpers.js';

const log = createModuleLogger('routes/callback-atlas-continuation');
const CHECKPOINT_CLAIM_KEY = 'atlas-continuation-checkpoint';

const atlasContinuationSchema = z
  .object({
    status: z.enum(['continue', 'completed', 'needs_approval', 'blocked', 'failed']),
    objective: z.string().trim().min(1).max(800),
    checkpoint: z.string().trim().min(1).max(2_000),
    nextStep: z.string().trim().min(1).max(800).optional(),
    evidence: z.string().trim().min(1).max(1_500).optional(),
    delayMs: z.number().int().min(5_000).max(60_000).default(5_000),
  })
  .superRefine((value, ctx) => {
    if (
      (value.status === 'continue' || value.status === 'needs_approval' || value.status === 'blocked') &&
      !value.nextStep
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nextStep'],
        message: `nextStep is required when status=${value.status}`,
      });
    }
  });

export interface AtlasContinuationRouteDeps {
  registry: InvocationRegistry;
  controller: AtlasContinuationController;
}

export function registerCallbackAtlasContinuationRoutes(app: FastifyInstance, deps: AtlasContinuationRouteDeps): void {
  app.post('/api/callbacks/atlas-continuation', async (request, reply) => {
    const record = requireCallbackAuth(request, reply);
    if (!record) return;
    if (record.agentId !== ATLAS_AGENT_ID) {
      reply.status(403);
      return { error: 'atlas-continuation is restricted to oss-maintainer' };
    }

    const parsed = atlasContinuationSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      return { error: 'Invalid request body', details: parsed.error.issues };
    }

    if (!(await deps.registry.isLatest(record.invocationId))) {
      reply.status(409);
      return { error: 'stale invocation cannot checkpoint or schedule continuation' };
    }

    const firstCheckpoint = await deps.registry.claimClientMessageId(record.invocationId, CHECKPOINT_CLAIM_KEY);
    if (!firstCheckpoint) {
      const latest = deps.controller.getLatest(record.threadId);
      return { status: 'duplicate', run: latest };
    }

    try {
      const actor = deriveCallbackActor(record);
      const result = await deps.controller.checkpoint({ ...actor, createdAt: record.createdAt }, parsed.data);
      if (result.outcome === 'conflict') {
        reply.status(409);
        return { status: 'stopped', reason: result.reason, run: result.run };
      }
      if (result.outcome === 'scheduled') {
        return {
          status: 'ok',
          scheduled: true,
          runId: result.run.runId,
          round: result.run.round,
          maxRounds: result.run.maxRounds,
          errorCount: result.run.errorCount,
          maxErrors: result.run.maxErrors,
          wakeAt: result.wakeAt,
        };
      }
      return {
        status: result.outcome === 'duplicate' ? 'duplicate' : 'ok',
        scheduled: false,
        run: result.run,
      };
    } catch (error) {
      log.error({ error, threadId: record.threadId, invocationId: record.invocationId }, 'checkpoint failed');
      reply.status(500);
      return { error: 'Failed to persist or schedule Atlas continuation; loop stopped fail-closed' };
    }
  });
}
