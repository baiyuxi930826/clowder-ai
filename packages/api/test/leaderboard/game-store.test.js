import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { GameStore } from '../../dist/domains/leaderboard/game-store.js';

const CAT_NAMES = { opus: 'Lead Architect', codex: 'Code Reviewer', gemini: 'Frontend Designer' };

describe('GameStore', () => {
  it('appends a record and assigns an id', () => {
    const store = new GameStore();
    const rec = store.append({ game: 'agent-kill', agentId: 'opus', result: 'win', timestamp: 1000 });
    assert.ok(rec.id, 'should have an id');
    assert.equal(rec.game, 'agent-kill');
    assert.equal(rec.agentId, 'opus');
    assert.equal(store.size, 1);
  });

  it('getByAgent filters by agentId', () => {
    const store = new GameStore();
    store.append({ game: 'agent-kill', agentId: 'opus', result: 'win', timestamp: 1000 });
    store.append({ game: 'agent-kill', agentId: 'codex', result: 'lose', timestamp: 2000 });
    store.append({ game: 'who-spy', agentId: 'opus', result: 'shame', timestamp: 3000 });
    assert.equal(store.getByAgent('opus').length, 2);
    assert.equal(store.getByAgent('codex').length, 1);
    assert.equal(store.getByAgent('gemini').length, 0);
  });

  it('getByGame filters by game', () => {
    const store = new GameStore();
    store.append({ game: 'agent-kill', agentId: 'opus', result: 'win', timestamp: 1000 });
    store.append({ game: 'who-spy', agentId: 'opus', result: 'shame', timestamp: 2000 });
    store.append({ game: 'agent-kill', agentId: 'codex', result: 'mvp', timestamp: 3000 });
    assert.equal(store.getByGame('agent-kill').length, 2);
    assert.equal(store.getByGame('who-spy').length, 1);
  });

  it('computeGameStats counts agent-kill wins and mvps', () => {
    const store = new GameStore();
    store.append({ game: 'agent-kill', agentId: 'opus', result: 'win', timestamp: 1000 });
    store.append({ game: 'agent-kill', agentId: 'opus', result: 'mvp', timestamp: 2000 });
    store.append({ game: 'agent-kill', agentId: 'codex', result: 'lose', timestamp: 3000 });
    store.append({ game: 'agent-kill', agentId: 'codex', result: 'win', timestamp: 4000 });

    const stats = store.computeGameStats(CAT_NAMES);
    assert.equal(stats.agentTeamDrill.wins, 3); // opus win + opus mvp + codex win
    assert.equal(stats.agentTeamDrill.mvps, 1);
    assert.ok(stats.agentTeamDrill.topAgent);
    assert.equal(stats.agentTeamDrill.topAgent.agentId, 'opus'); // 2 wins vs codex 1
    assert.equal(stats.agentTeamDrill.topAgent.displayName, 'Lead Architect');
  });

  it('computeGameStats counts who-spy shame', () => {
    const store = new GameStore();
    store.append({ game: 'who-spy', agentId: 'opus', result: 'shame', timestamp: 1000 });
    store.append({ game: 'who-spy', agentId: 'opus', result: 'shame', timestamp: 2000 });
    store.append({ game: 'who-spy', agentId: 'codex', result: 'shame', timestamp: 3000 });
    store.append({ game: 'who-spy', agentId: 'gemini', result: 'win', timestamp: 4000 });

    const stats = store.computeGameStats(CAT_NAMES);
    assert.equal(stats.whoSpy.shameCount, 3);
    assert.ok(stats.whoSpy.shameAgent);
    assert.equal(stats.whoSpy.shameAgent.agentId, 'opus'); // 2 shames vs codex 1
  });

  it('computeGameStats returns undefined topAgent/shameAgent when no records', () => {
    const store = new GameStore();
    const stats = store.computeGameStats(CAT_NAMES);
    assert.equal(stats.agentTeamDrill.wins, 0);
    assert.equal(stats.agentTeamDrill.mvps, 0);
    assert.equal(stats.agentTeamDrill.topAgent, undefined);
    assert.equal(stats.whoSpy.shameCount, 0);
    assert.equal(stats.whoSpy.shameAgent, undefined);
  });
});
