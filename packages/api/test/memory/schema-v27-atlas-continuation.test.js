import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import Database from 'better-sqlite3';

describe('V27 migration — Atlas bounded continuation', () => {
  it('creates the durable continuation run table and indexes', async () => {
    const { applyMigrations, CURRENT_SCHEMA_VERSION } = await import('../../dist/domains/memory/schema.js');
    const db = new Database(':memory:');
    try {
      applyMigrations(db);
      assert.equal(CURRENT_SCHEMA_VERSION, 27);
      const columns = db
        .prepare('PRAGMA table_info(atlas_continuation_runs)')
        .all()
        .map((row) => row.name);
      for (const name of [
        'run_id',
        'thread_id',
        'agent_id',
        'user_id',
        'status',
        'round',
        'max_rounds',
        'error_count',
        'max_errors',
        'expires_at',
        'pending_task_id',
        'last_checkpoint_invocation_id',
      ]) {
        assert.ok(columns.includes(name), `missing ${name}`);
      }
      const version = db.prepare('SELECT MAX(version) AS v FROM schema_version').get();
      assert.equal(version.v, 27);
    } finally {
      db.close();
    }
  });
});
