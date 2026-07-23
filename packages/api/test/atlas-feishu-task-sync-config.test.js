import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

describe('F240 Phase E Atlas Feishu runtime config', () => {
  it('is disabled by default', async () => {
    const { readAtlasFeishuTaskSyncConfig } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncConfig.js'
    );
    assert.equal(readAtlasFeishuTaskSyncConfig({}), null);
  });

  it('supports dedicated Base, existing Base, and explicit table modes', async () => {
    const { readAtlasFeishuTaskSyncConfig } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncConfig.js'
    );
    const auto = readAtlasFeishuTaskSyncConfig({
      ATLAS_FEISHU_SYNC_ENABLED: 'true',
      ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
    });
    assert.equal(auto.explicitTarget, undefined);
    assert.equal(auto.identity, 'user');
    assert.equal(auto.intervalMs, 15_000);
    assert.equal(auto.cliConfigDir, '/var/lib/clowder/atlas-lark-cli');

    const existingBase = readAtlasFeishuTaskSyncConfig({
      ATLAS_FEISHU_SYNC_ENABLED: 'true',
      ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
      ATLAS_FEISHU_BASE_TOKEN: 'existing-base-token',
    });
    assert.equal(existingBase.existingBaseToken, 'existing-base-token');
    assert.equal(existingBase.explicitTarget, undefined);

    const explicit = readAtlasFeishuTaskSyncConfig({
      ATLAS_FEISHU_SYNC_ENABLED: 'true',
      ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
      ATLAS_FEISHU_BASE_TOKEN: 'base-token',
      ATLAS_FEISHU_TABLE_ID: 'table-id',
      ATLAS_FEISHU_ISSUE_TABLE_ID: 'issue-table-id',
      ATLAS_FEISHU_IDENTITY: 'bot',
      ATLAS_FEISHU_SYNC_INTERVAL_MS: '30000',
    });
    assert.deepEqual(explicit.explicitTarget, { baseToken: 'base-token', tableId: 'table-id', url: null });
    assert.deepEqual(explicit.issueTarget, { baseToken: 'base-token', tableId: 'issue-table-id', url: null });
    assert.equal(explicit.identity, 'bot');
    assert.equal(explicit.intervalMs, 30_000);
  });

  it('rejects a table without a Base and invalid worker bounds', async () => {
    const { readAtlasFeishuTaskSyncConfig } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncConfig.js'
    );
    assert.throws(
      () =>
        readAtlasFeishuTaskSyncConfig({
          ATLAS_FEISHU_SYNC_ENABLED: 'true',
          ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
          ATLAS_FEISHU_TABLE_ID: 'table-only',
        }),
      /requires ATLAS_FEISHU_BASE_TOKEN/,
    );
    assert.throws(
      () =>
        readAtlasFeishuTaskSyncConfig({
          ATLAS_FEISHU_SYNC_ENABLED: 'true',
          ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
          ATLAS_FEISHU_ISSUE_TABLE_ID: 'issue-table-only',
        }),
      /ATLAS_FEISHU_ISSUE_TABLE_ID requires ATLAS_FEISHU_BASE_TOKEN/,
    );
    assert.throws(
      () =>
        readAtlasFeishuTaskSyncConfig({
          ATLAS_FEISHU_SYNC_ENABLED: 'true',
          ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
          ATLAS_FEISHU_IDENTITY: 'admin',
        }),
      /user or bot/,
    );
    assert.throws(
      () =>
        readAtlasFeishuTaskSyncConfig({
          ATLAS_FEISHU_SYNC_ENABLED: 'true',
          ATLAS_FEISHU_CLI_CONFIG_DIR: '/var/lib/clowder/atlas-lark-cli',
          ATLAS_FEISHU_SYNC_INTERVAL_MS: '100',
        }),
      /between 5000 and 300000/,
    );
  });

  it('requires an absolute Atlas-only lark-cli config directory', async () => {
    const { readAtlasFeishuTaskSyncConfig } = await import(
      '../dist/domains/agents/services/agents/continuation/AtlasFeishuTaskSyncConfig.js'
    );
    assert.throws(
      () => readAtlasFeishuTaskSyncConfig({ ATLAS_FEISHU_SYNC_ENABLED: 'true' }),
      /ATLAS_FEISHU_CLI_CONFIG_DIR is required/,
    );
    assert.throws(
      () =>
        readAtlasFeishuTaskSyncConfig({
          ATLAS_FEISHU_SYNC_ENABLED: 'true',
          ATLAS_FEISHU_CLI_CONFIG_DIR: './shared-lark-config',
        }),
      /must be absolute/,
    );
  });

  it('registers every env var and masks the Base token', async () => {
    const { ENV_VARS } = await import('../dist/config/env-registry.js');
    const byName = new Map(ENV_VARS.map((entry) => [entry.name, entry]));
    for (const name of [
      'ATLAS_FEISHU_SYNC_ENABLED',
      'ATLAS_FEISHU_CLI_CONFIG_DIR',
      'ATLAS_FEISHU_BASE_TOKEN',
      'ATLAS_FEISHU_TABLE_ID',
      'ATLAS_FEISHU_ISSUE_TABLE_ID',
      'ATLAS_FEISHU_IDENTITY',
      'ATLAS_FEISHU_SYNC_INTERVAL_MS',
    ]) {
      assert.ok(byName.has(name), `missing env registry entry ${name}`);
    }
    assert.equal(byName.get('ATLAS_FEISHU_BASE_TOKEN').sensitive, true);
    assert.equal(byName.get('ATLAS_FEISHU_SYNC_ENABLED').runtimeEditable, false);
  });
});
