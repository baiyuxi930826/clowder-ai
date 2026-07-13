import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import Fastify from 'fastify';

const MOCK_HINDSIGHT = {
  recall: async () => [],
  retain: async () => {},
  reflect: async () => '',
  ensureBank: async () => {},
  isHealthy: async () => true,
};

describe('F209 entity seeds', () => {
  it('resolves the default git-tracked seed file from built API dist', async () => {
    const { getDefaultEntitySeedPath, loadExplicitEntitySeeds } = await import(
      '../../dist/domains/memory/entity-seeds.js'
    );

    const defaultPath = getDefaultEntitySeedPath();
    assert.ok(defaultPath.endsWith('/config/entity-seeds.json'), defaultPath);
    assert.equal(existsSync(defaultPath), true);

    const seeds = loadExplicitEntitySeeds(defaultPath);
    const landy = seeds.find((entity) => entity.entityId === 'person:landy');
    assert.ok(landy, 'default seed file should include person:landy');
    assert.ok(landy.aliases.includes('operator'));
    assert.ok(landy.aliases.includes('co-creator'));
  });

  it('loads explicit person seeds and one-way roster agent aliases on memory startup', async () => {
    const { createMemoryServices } = await import('../../dist/domains/memory/factory.js');

    const root = mkdtempSync(join(tmpdir(), 'f209-entity-seeds-'));
    const docsRoot = join(root, 'docs');
    const markersDir = join(root, 'markers');
    mkdirSync(docsRoot, { recursive: true });
    mkdirSync(markersDir, { recursive: true });
    const seedPath = join(root, 'entity-seeds.json');
    writeFileSync(
      seedPath,
      `${JSON.stringify(
        {
          version: 1,
          entities: [
            {
              entityId: 'person:landy',
              type: 'person',
              canonicalName: 'You',
              aliases: ['you', 'co-creator', 'operator', 'you'],
              provenance: [
                {
                  source: 'F209 Phase B.1 test seed',
                  anchor: 'F209',
                  date: '2026-05-23',
                },
              ],
              updatedAt: '2026-05-23T00:00:00.000Z',
            },
          ],
        },
        null,
        2,
      )}\n`,
      'utf-8',
    );

    try {
      const services = await createMemoryServices({
        type: 'sqlite',
        sqlitePath: join(root, 'evidence.sqlite'),
        docsRoot,
        markersDir,
        globalDbPath: join(root, 'global.sqlite'),
        dataDir: join(root, 'collections'),
        entitySeedPath: seedPath,
      });

      const landy = await services.store.getEntity('person:landy');
      assert.ok(landy, 'explicit person seed should be loaded');
      assert.deepEqual(landy.aliases.sort(), ['operator', 'you', 'you', 'co-creator'].sort());
      assert.equal(landy.provenance[0]?.source, 'F209 Phase B.1 test seed');

      const codex = await services.store.getEntity('agent:codex');
      assert.ok(codex, 'agent roster should seed retrieval anchors');
      assert.equal(codex.type, 'agent');
      assert.equal(codex.canonicalName, 'codex', 'agent canonical name should be a specific retrieval anchor');
      assert.ok(codex.aliases.includes('@codex'), 'raw roster mention should be preserved');
      assert.ok(codex.aliases.includes('codex'), 'bare agent id should be searchable');
      assert.equal(codex.aliases.includes('砚砚'), false, 'shared nicknames should not become specific agent aliases');
      assert.equal(codex.aliases.includes('code-reviewer'), false, 'role id should not become a agent alias');
      assert.equal(codex.aliases.includes('Code Reviewer'), false, 'bare role mention should not become a agent alias');
      assert.ok(codex.aliases.includes('@Code Reviewer'), 'explicit raw role mention can remain a routed alias');
      assert.equal(codex.provenance[0]?.source, 'F032 roster');

      const gpt52 = await services.store.getEntity('agent:gpt52');
      assert.ok(gpt52, 'same-family variants should seed retrieval anchors');
      assert.equal(gpt52.aliases.includes('砚砚'), false, 'shared nicknames should not leak onto variants');

      const opus = await services.store.getEntity('agent:opus');
      assert.ok(opus, 'default role agent should seed retrieval anchors');
      assert.equal(opus.canonicalName, 'opus', 'family-level display names should not become canonical names');
      assert.equal(
        opus.aliases.includes('Lead Architect'),
        false,
        'bare role display name should not become a agent alias',
      );
      assert.equal(opus.aliases.includes('宪宪'), false, 'shared role nicknames should not become agent aliases');
      assert.ok(opus.aliases.includes('@Lead Architect'), 'explicit raw role mention can remain a routed alias');

      const opus47 = await services.store.getEntity('agent:opus-47');
      assert.ok(opus47, 'variant agents should seed retrieval anchors');
      assert.equal(opus47.canonicalName, 'Lead Architect Opus 4.7', 'specific variant name can be canonical');
      assert.equal(
        opus47.aliases.includes('Lead Architect'),
        false,
        'role display name should not become a variant alias',
      );
      assert.equal(opus47.aliases.includes('Opus 4.7'), false, 'variant label should not become a agent alias');
      assert.ok(opus47.aliases.includes('Lead Architect4.7'), 'explicit variant mention should remain searchable');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('preserves explicit agent seeds when roster entity IDs collide', async () => {
    const { createMemoryServices } = await import('../../dist/domains/memory/factory.js');

    const root = mkdtempSync(join(tmpdir(), 'f209-explicit-agent-seeds-'));
    const docsRoot = join(root, 'docs');
    const markersDir = join(root, 'markers');
    mkdirSync(docsRoot, { recursive: true });
    mkdirSync(markersDir, { recursive: true });
    const seedPath = join(root, 'entity-seeds.json');
    writeFileSync(
      seedPath,
      `${JSON.stringify(
        {
          version: 1,
          entities: [
            {
              entityId: 'agent:codex',
              type: 'agent',
              canonicalName: 'Curated Codex',
              aliases: ['curated-codex', 'review-guardian'],
              provenance: [
                {
                  source: 'F209 Phase B.1 explicit test seed',
                  anchor: 'entity-seeds.json',
                  date: '2026-05-23',
                },
              ],
              updatedAt: '2026-05-23T00:00:00.000Z',
            },
          ],
        },
        null,
        2,
      )}\n`,
      'utf-8',
    );

    try {
      const services = await createMemoryServices({
        type: 'sqlite',
        sqlitePath: join(root, 'evidence.sqlite'),
        docsRoot,
        markersDir,
        globalDbPath: join(root, 'global.sqlite'),
        dataDir: join(root, 'collections'),
        entitySeedPath: seedPath,
      });

      const codex = await services.store.getEntity('agent:codex');
      assert.ok(codex, 'explicit agent seed should be loaded');
      assert.equal(codex.canonicalName, 'Curated Codex');
      assert.deepEqual(codex.aliases.sort(), ['curated-codex', 'review-guardian'].sort());
      assert.equal(codex.provenance[0]?.source, 'F209 Phase B.1 explicit test seed');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('lets /api/evidence/search find operator evidence that only mentions co-creator after seed load', async () => {
    const { createMemoryServices } = await import('../../dist/domains/memory/factory.js');
    const { evidenceRoutes } = await import('../../dist/routes/evidence.js');

    const root = mkdtempSync(join(tmpdir(), 'f209-entity-seed-dogfood-'));
    const docsRoot = join(root, 'docs');
    const markersDir = join(root, 'markers');
    mkdirSync(docsRoot, { recursive: true });
    mkdirSync(markersDir, { recursive: true });
    const seedPath = join(root, 'entity-seeds.json');
    writeFileSync(
      seedPath,
      `${JSON.stringify(
        {
          version: 1,
          entities: [
            {
              entityId: 'person:landy',
              type: 'person',
              canonicalName: 'You',
              aliases: ['you', 'co-creator', 'operator', 'you'],
              provenance: [{ source: 'F209 Phase B.1 test seed', anchor: 'F209', date: '2026-05-23' }],
              updatedAt: '2026-05-23T00:00:00.000Z',
            },
          ],
        },
        null,
        2,
      )}\n`,
      'utf-8',
    );

    try {
      const services = await createMemoryServices({
        type: 'sqlite',
        sqlitePath: join(root, 'evidence.sqlite'),
        docsRoot,
        markersDir,
        globalDbPath: join(root, 'global.sqlite'),
        dataDir: join(root, 'collections'),
        entitySeedPath: seedPath,
      });

      await services.store.upsert([
        {
          anchor: 'thread-f209-b1-dogfood',
          kind: 'thread',
          status: 'active',
          title: 'Alias dogfood thread',
          summary: 'co-creator asked whether the evidence recall dogfood loop is real.',
          updatedAt: '2026-05-23T00:00:00.000Z',
        },
      ]);

      const app = Fastify();
      await app.register(evidenceRoutes, {
        hindsightClient: MOCK_HINDSIGHT,
        sharedBank: 'agent-studio-shared',
        evidenceStore: services.store,
      });
      await app.ready();

      const res = await app.inject({
        method: 'GET',
        url: '/api/evidence/search?q=operator&limit=5',
      });
      await app.close();

      assert.equal(res.statusCode, 200);
      const body = res.json();
      const results = body.results;
      const hit = results.find((item) => item.anchor === 'thread-f209-b1-dogfood');
      assert.ok(hit, 'operator query should retrieve evidence that only contains co-creator');
      assert.equal(hit.matchReason, 'entity:person:landy');
      assert.equal(hit.entityMatches?.[0]?.matchedAlias, 'operator');
      assert.equal(hit.entityMatches?.[0]?.surface, 'co-creator');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
