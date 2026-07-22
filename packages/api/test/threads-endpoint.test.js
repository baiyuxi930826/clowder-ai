/**
 * Thread API endpoint tests
 * POST /api/threads, GET /api/threads, GET /api/threads/:id,
 * PATCH /api/threads/:id, DELETE /api/threads/:id
 */

import assert from 'node:assert/strict';
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import Fastify from 'fastify';

describe('Thread API', () => {
  let app;
  let threadStore;
  let tmpRoots = [];
  let originalWorkspaceRoot;
  let originalRuntimeRoot;

  beforeEach(async () => {
    originalWorkspaceRoot = process.env.AGENT_STUDIO_WORKSPACE_ROOT;
    originalRuntimeRoot = process.env.AGENT_STUDIO_RUNTIME_ROOT;
    tmpRoots = [];

    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');

    threadStore = new ThreadStore();
    app = Fastify();
    await app.register(threadsRoutes, { threadStore });
    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
    if (originalWorkspaceRoot === undefined) delete process.env.AGENT_STUDIO_WORKSPACE_ROOT;
    else process.env.AGENT_STUDIO_WORKSPACE_ROOT = originalWorkspaceRoot;
    if (originalRuntimeRoot === undefined) delete process.env.AGENT_STUDIO_RUNTIME_ROOT;
    else process.env.AGENT_STUDIO_RUNTIME_ROOT = originalRuntimeRoot;
    await Promise.all(tmpRoots.map((dir) => rm(dir, { recursive: true, force: true })));
  });

  async function createTempWorkspace() {
    const dir = await mkdtemp(join(process.cwd(), '.tmp-bootcamp-workspace-'));
    tmpRoots.push(dir);
    return realpath(dir);
  }

  it('POST /api/threads creates a thread', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { userId: 'alice', title: 'My Chat' },
    });
    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.ok(body.id);
    assert.equal(body.title, 'My Chat');
    assert.equal(body.createdBy, 'alice');
    assert.deepEqual(body.participants, []);
  });

  it('POST /api/threads keeps omitted projectPath as default', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { userId: 'alice', title: 'Lobby Chat' },
    });
    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.projectPath, 'default');
  });

  it('POST /api/threads binds bootcamp threads without projectPath to AGENT_STUDIO_WORKSPACE_ROOT', async () => {
    const workspaceRoot = await createTempWorkspace();
    process.env.AGENT_STUDIO_WORKSPACE_ROOT = workspaceRoot;

    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      payload: {
        userId: 'alice',
        title: '智能体训练营',
        bootcampState: { v: 1, phase: 'phase-1-intro', startedAt: Date.now() },
      },
    });

    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.projectPath, workspaceRoot);
  });

  it('POST /api/threads refuses bootcamp threads in runtime mode when workspace root is missing', async () => {
    const runtimeRoot = await createTempWorkspace();
    delete process.env.AGENT_STUDIO_WORKSPACE_ROOT;
    process.env.AGENT_STUDIO_RUNTIME_ROOT = runtimeRoot;

    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      payload: {
        userId: 'alice',
        title: '智能体训练营',
        bootcampState: { v: 1, phase: 'phase-1-intro', startedAt: Date.now() },
      },
    });

    assert.equal(res.statusCode, 500);
    const body = JSON.parse(res.body);
    assert.match(body.error, /Bootcamp workspace root/);
  });

  it('POST /api/threads with pinned=true creates a pinned thread', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { userId: 'alice', title: 'Pinned Chat', pinned: true },
    });
    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.pinned, true);
    assert.ok(body.pinnedAt);
  });

  it('POST /api/threads with backlogItemId links the thread when item exists', async () => {
    // Pre-create the backlog item so validation passes
    const { BacklogStore } = await import('../dist/domains/agents/services/stores/ports/BacklogStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');

    const backlogStore = new BacklogStore();
    const item = backlogStore.create({
      userId: 'alice',
      title: 'F095 Sidebar',
      summary: 'sidebar nav',
      priority: 'medium',
      tags: [],
      createdBy: 'user',
    });

    const localThreadStore = new ThreadStore();
    const localApp = Fastify();
    await localApp.register(threadsRoutes, { threadStore: localThreadStore, backlogStore });
    await localApp.ready();

    const res = await localApp.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { userId: 'alice', title: 'Feat Thread', backlogItemId: item.id },
    });
    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.backlogItemId, item.id);

    await localApp.close();
  });

  it('POST /api/threads rejects non-existent backlogItemId with 400', async () => {
    const { BacklogStore } = await import('../dist/domains/agents/services/stores/ports/BacklogStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');

    const backlogStore = new BacklogStore();
    // No items created — 'ghost-feat' does not exist

    const localThreadStore = new ThreadStore();
    const localApp = Fastify();
    await localApp.register(threadsRoutes, { threadStore: localThreadStore, backlogStore });
    await localApp.ready();

    const res = await localApp.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { userId: 'alice', title: 'Ghost Thread', backlogItemId: 'ghost-feat' },
    });
    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res.body);
    assert.ok(body.error?.includes('backlog'));

    await localApp.close();
  });

  it('POST /api/threads rejects cross-user backlogItemId with 400', async () => {
    const { BacklogStore } = await import('../dist/domains/agents/services/stores/ports/BacklogStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');

    const backlogStore = new BacklogStore();
    // Create item owned by bob
    const bobItem = backlogStore.create({
      userId: 'bob',
      title: 'Bob Feature',
      summary: 'bob only',
      priority: 'medium',
      tags: [],
      createdBy: 'user',
    });

    const localThreadStore = new ThreadStore();
    const localApp = Fastify();
    await localApp.register(threadsRoutes, { threadStore: localThreadStore, backlogStore });
    await localApp.ready();

    // Alice tries to link bob's item
    const res = await localApp.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { userId: 'alice', title: 'Cross User', backlogItemId: bobItem.id },
    });
    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res.body);
    assert.ok(body.error?.includes('backlog'));

    await localApp.close();
  });

  it('POST /api/threads returns 401 for missing identity', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      payload: { title: 'No User' },
    });
    assert.equal(res.statusCode, 401);
  });

  it('POST /api/threads trusts localhost origin fallback and creates thread as default-user', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/threads',
      headers: { origin: 'http://localhost:3003' },
      payload: { title: 'Trusted Browser Create' },
    });
    assert.equal(res.statusCode, 201);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'Trusted Browser Create');
    assert.equal(body.createdBy, 'default-user');
  });

  it('GET /api/threads lists user threads', async () => {
    threadStore.create('alice', 'Thread A');
    threadStore.create('alice', 'Thread B');
    threadStore.create('bob', 'Thread C');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads',
      headers: { 'x-agent-studio-user': 'alice' },
    });
    const body = JSON.parse(res.body);
    // alice has 2 custom + default thread
    const titles = body.threads.map((t) => t.title);
    assert.ok(titles.includes('Thread A'));
    assert.ok(titles.includes('Thread B'));
    assert.ok(!titles.includes('Thread C'));
  });

  it('GET /api/threads trusts localhost origin fallback and lists default-user threads', async () => {
    threadStore.create('default-user', 'Browser Thread');
    threadStore.create('bob', 'Bob Thread');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads',
      headers: { origin: 'http://localhost:3003' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const titles = body.threads.map((t) => t.title);
    assert.ok(titles.includes('Browser Thread'));
    assert.ok(!titles.includes('Bob Thread'));
  });

  // [F155 Phase B] guideState removed from Thread — redaction test no longer applicable

  it('GET /api/threads supports case-insensitive title search via q', async () => {
    threadStore.create('alice', 'Frontend polish');
    threadStore.create('alice', 'Backend Thread Search');
    threadStore.create('alice', 'Random chat');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?q=thread',
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const titles = body.threads.map((t) => t.title);
    assert.deepEqual(titles, ['Backend Thread Search']);
  });

  it('GET /api/threads matches exact threadId via q', async () => {
    const t = threadStore.create('alice', 'Some thread');
    threadStore.create('alice', 'Another thread');

    const res = await app.inject({
      method: 'GET',
      url: `/api/threads?q=${t.id}`,
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.threads.length, 1);
    assert.equal(body.threads[0].id, t.id);
  });

  it('GET /api/threads filters by backlogItemIds without leaking other user threads', async () => {
    const aliceThread = threadStore.create('alice', 'Alice Linked');
    const bobThread = threadStore.create('bob', 'Bob Linked');
    const aliceOther = threadStore.create('alice', 'Alice Unlinked');

    threadStore.linkBacklogItem(aliceThread.id, 'b-alice-1');
    threadStore.linkBacklogItem(bobThread.id, 'b-bob-1');
    threadStore.linkBacklogItem(aliceOther.id, 'b-alice-2');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?backlogItemIds=b-alice-1,b-bob-1',
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const threadIds = body.threads.map((thread) => thread.id);
    const titles = body.threads.map((thread) => thread.title);

    assert.ok(threadIds.includes(aliceThread.id));
    assert.ok(!threadIds.includes(bobThread.id));
    assert.ok(!threadIds.includes(aliceOther.id));
    assert.ok(!titles.includes('Bob Linked'));
  });

  it('GET /api/threads rejects backlogItemIds with more than 50 IDs', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `id-${i}`).join(',');
    const res = await app.inject({
      method: 'GET',
      url: `/api/threads?backlogItemIds=${encodeURIComponent(ids)}`,
      headers: { 'x-agent-studio-user': 'alice' },
    });
    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res.body);
    assert.ok(body.error?.includes('50'));
  });

  it('GET /api/threads accepts backlogItemIds with exactly 50 IDs', async () => {
    const ids = Array.from({ length: 50 }, (_, i) => `id-${i}`).join(',');
    const res = await app.inject({
      method: 'GET',
      url: `/api/threads?backlogItemIds=${encodeURIComponent(ids)}`,
      headers: { 'x-agent-studio-user': 'alice' },
    });
    assert.equal(res.statusCode, 200);
  });

  it('GET /api/threads supports hasBacklogItemId=true without leaking other user threads', async () => {
    const aliceLinked = threadStore.create('alice', 'Alice Linked');
    const aliceUnlinked = threadStore.create('alice', 'Alice Unlinked');
    const bobLinked = threadStore.create('bob', 'Bob Linked');

    threadStore.linkBacklogItem(aliceLinked.id, 'b-alice-linked');
    threadStore.linkBacklogItem(bobLinked.id, 'b-bob-linked');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?hasBacklogItemId=true',
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const threadIds = body.threads.map((thread) => thread.id);
    const titles = body.threads.map((thread) => thread.title);

    assert.ok(threadIds.includes(aliceLinked.id));
    assert.ok(!threadIds.includes(aliceUnlinked.id));
    assert.ok(!threadIds.includes(bobLinked.id));
    assert.ok(!titles.includes('Bob Linked'));
  });

  it('GET /api/threads treats hasBacklogItemId=false as no filter', async () => {
    const aliceLinked = threadStore.create('alice', 'Alice Linked');
    const aliceUnlinked = threadStore.create('alice', 'Alice Unlinked');
    const bobLinked = threadStore.create('bob', 'Bob Linked');

    threadStore.linkBacklogItem(aliceLinked.id, 'b-alice-linked');
    threadStore.linkBacklogItem(bobLinked.id, 'b-bob-linked');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?hasBacklogItemId=false',
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const threadIds = body.threads.map((thread) => thread.id);
    const titles = body.threads.map((thread) => thread.title);

    assert.ok(threadIds.includes(aliceLinked.id));
    assert.ok(threadIds.includes(aliceUnlinked.id));
    assert.ok(!threadIds.includes(bobLinked.id));
    assert.ok(!titles.includes('Bob Linked'));
  });

  it('GET /api/threads with featureIds returns threadsByFeature grouped by title match', async () => {
    threadStore.create('alice', 'f058 phase A 实现');
    threadStore.create('alice', 'f058 phase B review');
    threadStore.create('alice', 'f042 prompt audit');
    threadStore.create('alice', 'unrelated thread');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?featureIds=f058,f042',
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.ok(body.threadsByFeature);
    assert.equal(body.threadsByFeature.F058?.length, 2);
    assert.equal(body.threadsByFeature.F042?.length, 1);
    assert.equal(body.threadsByFeature.F042[0].title, 'f042 prompt audit');
  });

  it('GET /api/threads with featureIds matches titles without leading zeros (f063 → f63)', async () => {
    threadStore.create('alice', 'f63 文件概览的冷启动守护');
    threadStore.create('alice', 'f63 文件预览');
    threadStore.create('alice', 'f063 padded title');

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?featureIds=F063',
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.ok(body.threadsByFeature);
    // Should match both "f63" (no leading zero) and "f063" (padded) variants
    assert.equal(body.threadsByFeature.F063?.length, 3);
  });

  it('GET /api/threads with featureIds rejects more than 50 IDs', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => `f${String(i).padStart(3, '0')}`).join(',');
    const res = await app.inject({
      method: 'GET',
      url: `/api/threads?featureIds=${encodeURIComponent(ids)}`,
      headers: { 'x-agent-studio-user': 'alice' },
    });
    assert.equal(res.statusCode, 400);
    const body = JSON.parse(res.body);
    assert.ok(body.error?.includes('50'));
  });

  it('GET /api/threads/:id returns thread details', async () => {
    const thread = threadStore.create('alice', 'Details Test');

    const res = await app.inject({
      method: 'GET',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.id, thread.id);
    assert.equal(body.title, 'Details Test');
  });

  // [F155 Phase B] guideState removed from Thread — redaction test no longer applicable

  it('GET /api/threads/:id returns 404 for nonexistent', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/threads/nonexistent-id',
    });
    assert.equal(res.statusCode, 404);
  });

  it('PATCH /api/threads/:id updates title', async () => {
    const thread = threadStore.create('alice', 'Old Title');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { title: 'New Title' },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'New Title');
  });

  it('PATCH /api/threads/:id marks renamed threads dirty for evidence search', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const calls = [];
    const indexBuilder = {
      markThreadDirty(threadId) {
        calls.push(['mark', threadId]);
      },
      async flushDirtyThreads() {
        calls.push(['flush']);
        return 1;
      },
    };
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, indexBuilder });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Indexed Title');
    const res = await isolated.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { title: 'New Indexed Title' },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(calls, [['mark', thread.id], ['flush']]);

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title generates an editable candidate without persisting it', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const calls = [];
    const indexBuilder = {
      markThreadDirty(threadId) {
        calls.push(['mark', threadId]);
      },
      async flushDirtyThreads() {
        calls.push(['flush']);
        return 1;
      },
    };
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore, indexBuilder });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '我需要在更多菜单里面新增一个根据会话内容自动重新命名的按钮。',
      mentions: [],
      timestamp: Date.now(),
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: '实现一个自动重命名入口，读取整个会话任务内容后更新 thread title。',
      mentions: [],
      timestamp: Date.now() + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '命名要突出按钮和会话内容' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.ok(body.title.includes('自动重命名') || body.title.includes('重新命名'));
    assert.equal((await threadStore.get(thread.id)).title, 'Old Thread Title');
    assert.deepEqual(calls, []);

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title prefers the user goal over implementation notes', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content:
        '@all 我需要在这个更多里面，新增一个根据会话内容自动重新命名的按钮，我点击之后，根据我给出的提示词和整个会话任务内容重新总结，改出一个会话命名',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content:
        '- 后端读取最近会话消息，本地提取一个简洁标题，持久化到 thread title，并复用现有 evidence index dirty/flush 机制。',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '根据整个任务内容生成一个简洁标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.match(body.title, /会话内容|重命名|命名/);
    assert.doesNotMatch(body.title, /后端读取|持久化|thread/);

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title preserves user-authored bullet goals', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '- 新增 OAuth 登录',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: '实现 OAuth 登录入口。',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成一个简洁标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, '新增 OAuth 登录');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title ignores review and merge status lines', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '我想实现会话命名功能，点击后根据整个任务内容生成一个简洁准确的中文会话名。',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'kimi',
      content: '结论：**会话命名功能不能视为完成，需要下一轮实现/ review/merge**。',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '命名要突出根因和会话命名功能' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.match(body.title, /会话命名|中文会话名/);
    assert.doesNotMatch(body.title, /不能视为完成|review|merge/);

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title sends all thread messages to the title generator', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let receivedMessages = [];
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator(input) {
        receivedMessages = input.messages;
        return input.messages.some((message) => message.content.includes('最早的会话命名需求'))
          ? '最早的会话命名需求'
          : '截断后的命名';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '最早的会话命名需求：标题必须保留原始任务背景。',
      mentions: [],
      timestamp: startedAt,
    });
    for (let i = 1; i <= 200; i += 1) {
      localMessageStore.append({
        threadId: thread.id,
        userId: 'alice',
        agentId: 'opus',
        content: `后续执行消息 ${i}`,
        mentions: [],
        timestamp: startedAt + i,
      });
    }

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '根据整个任务内容生成一个简洁标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, '最早的会话命名需求');
    assert.equal(receivedMessages.length, 201);
    assert.equal(receivedMessages[0].content, '最早的会话命名需求：标题必须保留原始任务背景。');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title excludes hidden internal messages from the title generator', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let receivedMessages = [];
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator(input) {
        receivedMessages = input.messages;
        return 'Visible Planning Thread';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: 'Hidden context briefing should never influence title generation.',
      mentions: [],
      timestamp: startedAt,
      extra: { systemKind: 'context_briefing' },
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: 'Routing guard diagnostic should never influence title generation.',
      mentions: [],
      timestamp: startedAt + 1,
      source: { connector: 'routing-guard-failure' },
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: 'Visible planning message for the thread title.',
      mentions: [],
      timestamp: startedAt + 2,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: 'Use visible content only' },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(
      receivedMessages.map((message) => message.content),
      ['Visible planning message for the thread title.'],
    );

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title ignores unmarked bootstrap context when extracting a candidate', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '给会话列表新增一个可编辑的智能命名确认弹窗。',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content:
        '[导航]\n真相源: 未定位\n[/导航]\n[对话历史增量 - 智能窗口: 200 条以前的原始任务/需求消息和“根据会话内容”不应作为候选名称]\nDispatch Mission Context\nmission: 会话命名功能\nwork_item: 会话命名功能',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '根据会话内容生成名称' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, '会话列表新增一个可编辑的智能命名确认弹窗');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title excludes conversation-history envelopes from title generator input', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const receivedMessages = [];
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator({ messages }) {
        receivedMessages.push(...messages);
        return '智能命名确认弹窗';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '[对话历史增量 - 未发送过 2 条]\n[04:54 UTC Owen] 根据会话内容生成名称\n[/对话历史]',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '会话列表新增智能命名确认弹窗。',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '根据会话内容生成名称' },
    });

    assert.equal(res.statusCode, 200);
    assert.deepEqual(
      receivedMessages.map((message) => message.content),
      ['会话列表新增智能命名确认弹窗。'],
    );

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title uses prompt terms to choose the title source', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '新增一个自动重命名按钮。整理 API 文档和接口说明。',
      mentions: [],
      timestamp: Date.now(),
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '突出 API 文档，不要突出按钮' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.ok(body.title.includes('API文档') || body.title.includes('接口说明'));

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title uses agent context when the latest user message is only continue', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '继续',
      mentions: [],
      timestamp: Date.now(),
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: '会话命名功能：实现自动标题生成并刷新 thread evidence 索引。',
      mentions: [],
      timestamp: Date.now() + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '根据整个任务内容生成一个简洁标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.match(body.title, /会话命名|自动标题|evidence索引/);
    assert.notEqual(body.title, '继续');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title does not boost acknowledgement-only user candidates', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '继续',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: 'OAuth 登录入口',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成一个简洁标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'OAuth 登录入口');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title preserves user-authored PR review goals', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    const startedAt = Date.now();
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: 'Implement a PR review dashboard',
      mentions: [],
      timestamp: startedAt,
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'opus',
      content: 'Dashboard metrics',
      mentions: [],
      timestamp: startedAt + 1,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成一个简洁标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'Implement a PR review dashboard');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title can use an injected generator and sanitizes the result', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let receivedPrompt = null;
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator(input) {
        receivedPrompt = input.prompt;
        return '## 会话命名功能落地\n\n多余说明';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '实现会话命名功能。',
      mentions: [],
      timestamp: Date.now(),
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '保留功能关键词' },
    });

    assert.equal(res.statusCode, 200);
    assert.equal(receivedPrompt, '保留功能关键词');
    const body = JSON.parse(res.body);
    assert.equal(body.title, '会话命名功能落地');
    assert.equal((await threadStore.get(thread.id)).title, 'Old Thread Title');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title preserves version-like generated title prefixes', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator() {
        return '2.0 migration plan';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '2.0 migration plan',
      mentions: [],
      timestamp: Date.now(),
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, '2.0 migration plan');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title preserves spaces in generated English titles', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator() {
        return '## Fix API docs\n\nextra detail';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Old Thread Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: 'Fix API docs before publishing.',
      mentions: [],
      timestamp: Date.now(),
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'Fix API docs');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title filters unusable content before calling the title generator', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let generatorCalled = false;
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator() {
        generatorCalled = true;
        return '不应该生成的标题';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Keep Original Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '   ',
      mentions: [],
      timestamp: Date.now(),
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '这个已删除内容不应该参与命名',
      mentions: [],
      timestamp: Date.now() + 1,
      deletedAt: Date.now() + 2,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成标题' },
    });

    assert.equal(res.statusCode, 400);
    assert.equal(generatorCalled, false);
    assert.equal((await threadStore.get(thread.id)).title, 'Keep Original Title');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title filters internal system messages before calling the title generator', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let receivedMessages = [];
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator(input) {
        receivedMessages = input.messages;
        return input.messages.some((message) => message.content.includes('隐藏的内部路由诊断'))
          ? '隐藏的内部路由诊断'
          : '用户可见的会话命名需求';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Keep Original Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '用户可见的会话命名需求',
      mentions: [],
      timestamp: Date.now(),
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'system',
      content: '隐藏的内部路由诊断：context briefing',
      mentions: [],
      timestamp: Date.now() + 1,
      extra: { systemKind: 'context_briefing' },
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: 'system',
      content: '隐藏的内部路由诊断：routing guard',
      mentions: [],
      timestamp: Date.now() + 2,
      source: { connector: 'routing-guard-failure' },
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成标题' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, '用户可见的会话命名需求');
    assert.deepEqual(
      receivedMessages.map((message) => message.content),
      ['用户可见的会话命名需求'],
    );
    assert.equal((await threadStore.get(thread.id)).title, 'Keep Original Title');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title rejects cross-user title generation', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let generatorCalled = false;
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator() {
        generatorCalled = true;
        return 'Alice Secret Roadmap';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Alice Original Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: 'Alice secret roadmap: launch private naming work next week.',
      mentions: [],
      timestamp: Date.now(),
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'bob' },
      payload: { prompt: 'name this thread' },
    });

    assert.equal(res.statusCode, 403);
    assert.equal(generatorCalled, false);
    assert.equal((await threadStore.get(thread.id)).title, 'Alice Original Title');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title rejects trusted browser origin without session', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    let generatorCalled = false;
    const isolated = Fastify();
    await isolated.register(threadsRoutes, {
      threadStore,
      messageStore: localMessageStore,
      async autoTitleGenerator() {
        generatorCalled = true;
        return 'GeneratedTitle';
      },
    });
    await isolated.ready();

    const thread = threadStore.create('default-user', 'Default Original Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'default-user',
      agentId: null,
      content: 'Default user private naming source.',
      mentions: [],
      timestamp: Date.now(),
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { origin: 'http://localhost:3003' },
      payload: { prompt: 'name this thread' },
    });

    assert.equal(res.statusCode, 401);
    assert.equal(generatorCalled, false);
    assert.equal((await threadStore.get(thread.id)).title, 'Default Original Title');

    await isolated.close();
  });

  it('POST /api/threads/:id/auto-title returns 501 when message store is unavailable', async () => {
    const thread = threadStore.create('alice', 'No Message Store');

    const res = await app.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成标题' },
    });

    assert.equal(res.statusCode, 501);
  });

  it('POST /api/threads/:id/auto-title rejects threads without usable delivered content', async () => {
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const localMessageStore = new MessageStore();
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore, messageStore: localMessageStore });
    await isolated.ready();

    const thread = threadStore.create('alice', 'Keep Original Title');
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '   ',
      mentions: [],
      timestamp: Date.now(),
    });
    localMessageStore.append({
      threadId: thread.id,
      userId: 'alice',
      agentId: null,
      content: '这个已删除内容不应该参与命名',
      mentions: [],
      timestamp: Date.now() + 1,
      deletedAt: Date.now() + 2,
    });

    const res = await isolated.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/auto-title`,
      headers: { 'x-agent-studio-user': 'alice' },
      payload: { prompt: '生成标题' },
    });

    assert.equal(res.statusCode, 400);
    assert.equal((await threadStore.get(thread.id)).title, 'Keep Original Title');

    await isolated.close();
  });

  it('PATCH /api/threads/:id persists bubble display overrides via detail and list reads', async () => {
    const thread = threadStore.create('default-user', 'Bubble Override Test');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { bubbleThinking: 'collapsed', bubbleCli: 'expanded' },
    });
    assert.equal(patchRes.statusCode, 200);
    const patched = JSON.parse(patchRes.body);
    assert.equal(patched.bubbleThinking, 'collapsed');
    assert.equal(patched.bubbleCli, 'expanded');

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(detailRes.statusCode, 200);
    const detail = JSON.parse(detailRes.body);
    assert.equal(detail.bubbleThinking, 'collapsed');
    assert.equal(detail.bubbleCli, 'expanded');

    const listRes = await app.inject({
      method: 'GET',
      url: '/api/threads',
    });
    assert.equal(listRes.statusCode, 200);
    const listBody = JSON.parse(listRes.body);
    const listed = listBody.threads.find((item) => item.id === thread.id);
    assert.ok(listed, 'thread should be present in list');
    assert.equal(listed.bubbleThinking, 'collapsed');
    assert.equal(listed.bubbleCli, 'expanded');
  });

  it('PATCH /api/threads/:id clears bubble display overrides when set back to global', async () => {
    const thread = threadStore.create('default-user', 'Bubble Clear Test');
    threadStore.updateBubbleDisplay(thread.id, 'bubbleThinking', 'collapsed');
    threadStore.updateBubbleDisplay(thread.id, 'bubbleCli', 'expanded');

    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { bubbleThinking: 'global', bubbleCli: 'global' },
    });
    assert.equal(patchRes.statusCode, 200);
    const patched = JSON.parse(patchRes.body);
    assert.equal(patched.bubbleThinking, undefined);
    assert.equal(patched.bubbleCli, undefined);

    const detailRes = await app.inject({
      method: 'GET',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(detailRes.statusCode, 200);
    const detail = JSON.parse(detailRes.body);
    assert.equal(detail.bubbleThinking, undefined);
    assert.equal(detail.bubbleCli, undefined);
  });

  it('PATCH /api/threads/:id persists via threadStore.updateTitle (regression: Redis)', async () => {
    const persisted = {
      id: 'thread-1',
      projectPath: 'default',
      title: 'Original Title',
      createdBy: 'alice',
      participants: [],
      lastActiveAt: Date.now(),
      createdAt: Date.now(),
    };

    const fakeStore = {
      create: () => persisted,
      get: (threadId) => {
        if (threadId !== persisted.id) return null;
        // Simulate Redis hydration: return a fresh object on every read
        return {
          ...persisted,
          participants: [...persisted.participants],
        };
      },
      list: () => [persisted],
      listByProject: () => [persisted],
      addParticipants: () => {},
      getParticipants: () => [],
      updateTitle: (threadId, title) => {
        if (threadId === persisted.id) persisted.title = title;
      },
      updateLastActive: () => {},
      delete: () => true,
    };

    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const isolated = Fastify();
    await isolated.register(threadsRoutes, { threadStore: fakeStore });
    await isolated.ready();

    const res = await isolated.inject({
      method: 'PATCH',
      url: `/api/threads/${persisted.id}`,
      payload: { title: 'Renamed Title' },
    });

    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'Renamed Title');
    assert.equal(persisted.title, 'Renamed Title');

    await isolated.close();
  });

  it('PATCH /api/threads/:id returns 404 for nonexistent', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/threads/nonexistent-id',
      payload: { title: 'New Title' },
    });
    assert.equal(res.statusCode, 404);
  });

  it('PATCH /api/threads/:id returns 400 for blank title', async () => {
    const thread = threadStore.create('alice', 'Title Before');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { title: '   ' },
    });

    assert.equal(res.statusCode, 400);
  });

  it('PATCH /api/threads/:id sets pinned=true', async () => {
    const thread = threadStore.create('alice', 'Pin Test');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { pinned: true },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.pinned, true);
    assert.ok(body.pinnedAt > 0);
  });

  it('PATCH /api/threads/:id sets pinned=false', async () => {
    const thread = threadStore.create('alice', 'Unpin Test');
    threadStore.updatePin(thread.id, true);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { pinned: false },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.pinned, false);
    assert.equal(body.pinnedAt, null);
  });

  it('PATCH /api/threads/:id sets favorited=true', async () => {
    const thread = threadStore.create('alice', 'Fav Test');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { favorited: true },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.favorited, true);
    assert.ok(body.favoritedAt > 0);
  });

  it('PATCH /api/threads/:id sets favorited=false', async () => {
    const thread = threadStore.create('alice', 'Unfav Test');
    threadStore.updateFavorite(thread.id, true);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { favorited: false },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.favorited, false);
    assert.equal(body.favoritedAt, null);
  });

  it('PATCH /api/threads/:id can update pin and title together', async () => {
    const thread = threadStore.create('alice', 'Multi Update');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { title: 'New Title', pinned: true },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.title, 'New Title');
    assert.equal(body.pinned, true);
  });

  it('PATCH /api/threads/:id rejects mentionActionabilityMode-only payload (field removed)', async () => {
    const thread = threadStore.create('alice', 'Mention Mode Removed');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { mentionActionabilityMode: 'relaxed' },
    });
    assert.equal(res.statusCode, 400, 'mentionActionabilityMode is no longer a valid field');
  });

  it('PATCH /api/threads/:id returns 400 for empty body', async () => {
    const thread = threadStore.create('alice', 'Empty Body');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: {},
    });
    assert.equal(res.statusCode, 400);
  });

  it('PATCH /api/threads/:id rejects multiline routingPolicy reason', async () => {
    const thread = threadStore.create('alice', 'Routing Policy Validation');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: {
        routingPolicy: {
          v: 1,
          scopes: {
            review: {
              avoidAgents: ['opus'],
              reason: 'budget\ninject',
            },
          },
        },
      },
    });

    assert.equal(res.statusCode, 400);
  });

  it('DELETE /api/threads/:id soft-deletes thread (Phase D)', async () => {
    const thread = threadStore.create('alice', 'To Delete');

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 204);

    // Thread still exists but has deletedAt set (soft delete)
    const check = threadStore.get(thread.id);
    assert.ok(check, 'thread should still exist after soft delete');
    assert.ok(check.deletedAt, 'deletedAt should be set');
  });

  it('DELETE /api/threads/:id cannot delete default thread', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/threads/default',
    });
    assert.equal(res.statusCode, 400);
  });

  it('PATCH /api/threads/:id updates preferredWorkspaceMode', async () => {
    const thread = threadStore.create('alice', 'Community Thread');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { preferredWorkspaceMode: 'community' },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.preferredWorkspaceMode, 'community');

    const fetched = await app.inject({ method: 'GET', url: `/api/threads/${thread.id}` });
    assert.equal(JSON.parse(fetched.body).preferredWorkspaceMode, 'community');
  });

  it('PATCH /api/threads/:id rejects invalid preferredWorkspaceMode', async () => {
    const thread = threadStore.create('alice', 'Bad Mode Thread');

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { preferredWorkspaceMode: 'nonexistent' },
    });
    assert.equal(res.statusCode, 400);
  });
});

describe('Thread soft-delete preserves data (Phase D)', () => {
  let app;
  let threadStore;
  let messageStore;
  let taskStore;
  let memoryStore;

  beforeEach(async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const { TaskStore } = await import('../dist/domains/agents/services/stores/ports/TaskStore.js');
    const { MemoryStore } = await import('../dist/domains/agents/services/stores/ports/MemoryStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');

    threadStore = new ThreadStore();
    messageStore = new MessageStore();
    taskStore = new TaskStore();
    memoryStore = new MemoryStore();

    app = Fastify();
    await app.register(threadsRoutes, {
      threadStore,
      messageStore,
      taskStore,
      memoryStore,
    });
    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('DELETE /api/threads/:id soft-deletes but preserves messages, tasks, and memory', async () => {
    const thread = threadStore.create('alice', 'Cascade Test');
    const threadId = thread.id;

    // Add some messages
    messageStore.append({
      userId: 'alice',
      agentId: null,
      content: 'test message 1',
      mentions: [],
      timestamp: Date.now(),
      threadId,
    });
    messageStore.append({
      userId: 'alice',
      agentId: null,
      content: 'test message 2',
      mentions: [],
      timestamp: Date.now() + 1,
      threadId,
    });

    // Add a task
    taskStore.create({
      threadId,
      title: 'Test task',
      why: 'testing',
      createdBy: 'user',
    });

    // Add memory
    memoryStore.set({
      threadId,
      key: 'test-key',
      value: 'test-value',
      updatedBy: 'user',
    });

    // Verify data exists
    assert.equal(messageStore.getByThread(threadId).length, 2);
    assert.equal(taskStore.listByThread(threadId).length, 1);
    assert.equal(memoryStore.list(threadId).length, 1);

    // Soft-delete thread
    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${threadId}`,
    });
    assert.equal(res.statusCode, 204);

    // Thread still exists with deletedAt (soft delete)
    const after = threadStore.get(threadId);
    assert.ok(after, 'thread should still exist');
    assert.ok(after.deletedAt, 'deletedAt should be set');

    // Data preserved for potential restore
    assert.equal(messageStore.getByThread(threadId).length, 2);
    assert.equal(taskStore.listByThread(threadId).length, 1);
    assert.equal(memoryStore.list(threadId).length, 1);
  });
});

describe('Thread delete invocation protection (#35)', () => {
  it('DELETE returns 409 when thread has active invocation', async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');

    const threadStore = new ThreadStore();
    const thread = threadStore.create('alice', 'Active Thread');

    // guardDelete returns acquired:false when thread has active invocation
    const mockTracker = {
      guardDelete: (id) =>
        id === thread.id ? { acquired: false, release: () => {} } : { acquired: true, release: () => {} },
    };

    const app = Fastify();
    await app.register(threadsRoutes, { threadStore, invocationTracker: mockTracker });
    await app.ready();

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 409);
    const body = JSON.parse(res.body);
    assert.equal(body.code, 'ACTIVE_INVOCATION');

    // Thread should still exist
    assert.ok(threadStore.get(thread.id));

    await app.close();
  });

  it('DELETE succeeds when no active invocation', async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');

    const threadStore = new ThreadStore();
    const thread = threadStore.create('alice', 'Idle Thread');

    let released = false;
    const mockTracker = {
      guardDelete: () => ({
        acquired: true,
        release: () => {
          released = true;
        },
      }),
    };

    const app = Fastify();
    await app.register(threadsRoutes, { threadStore, invocationTracker: mockTracker });
    await app.ready();

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 204);
    // Guard must be released after delete
    assert.ok(released, 'delete guard should be released');

    await app.close();
  });

  it('guardDelete blocks start() during async delete window', async () => {
    const { InvocationTracker } = await import(
      '../dist/domains/agents/services/agents/invocation/InvocationTracker.js'
    );

    const tracker = new InvocationTracker();
    const threadId = 'race-test-thread';

    // 1. No active invocation — guard should succeed
    const guard = tracker.guardDelete(threadId);
    assert.ok(guard.acquired, 'guard should be acquired when no active invocation');

    // 2. While guard is held, start() should return pre-aborted controller
    const controller = tracker.start(threadId, 'user1');
    assert.ok(controller.signal.aborted, 'controller should be pre-aborted during delete guard');

    // 3. has() should return false (start didn't register the invocation)
    assert.ok(!tracker.has(threadId), 'thread should not have active invocation during delete guard');

    // 4. Release guard
    guard.release();

    // 5. After release, start() should work normally
    const controller2 = tracker.start(threadId, 'user2');
    assert.ok(!controller2.signal.aborted, 'controller should not be aborted after guard released');
    assert.ok(tracker.has(threadId), 'thread should have active invocation after normal start');

    // Cleanup
    tracker.complete(threadId);
  });
});

describe('Thread delete audit failure resilience (P1 fix)', () => {
  it('DELETE succeeds even when audit log append rejects', async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');
    const { getEventAuditLog } = await import('../dist/domains/agents/services/orchestration/EventAuditLog.js');

    const threadStore = new ThreadStore();
    const thread = threadStore.create('alice', 'Audit Fail Thread');

    const app = Fastify();
    await app.register(threadsRoutes, { threadStore });
    await app.ready();

    // Mock append to reject (simulates unwritable audit dir)
    const auditLog = getEventAuditLog();
    const originalAppend = auditLog.append.bind(auditLog);
    auditLog.append = () => Promise.reject(new Error('ENOTDIR: simulated audit failure'));

    // Track unhandled rejections
    let unhandled = false;
    const handler = () => {
      unhandled = true;
    };
    process.on('unhandledRejection', handler);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 204);

    // Give event loop a tick for any unhandled rejection to fire
    await new Promise((r) => setTimeout(r, 50));
    process.removeListener('unhandledRejection', handler);

    assert.equal(unhandled, false, 'audit failure must not cause unhandled rejection');
    // Phase D: soft delete — thread exists but has deletedAt
    const after = threadStore.get(thread.id);
    assert.ok(after, 'thread should still exist (soft delete)');
    assert.ok(after.deletedAt, 'deletedAt should be set');

    // Restore
    auditLog.append = originalAppend;
    await app.close();
  });
});

describe('F095 Phase D: Soft delete + trash bin', () => {
  let app;
  let threadStore;

  beforeEach(async () => {
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { threadsRoutes } = await import('../dist/routes/threads.js');

    threadStore = new ThreadStore();
    app = Fastify();
    await app.register(threadsRoutes, { threadStore });
    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('DELETE /api/threads/:id soft-deletes instead of hard-deleting', async () => {
    const thread = threadStore.create('alice', 'Soft Delete Me');

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 204);

    // Thread still exists but has deletedAt set
    const after = threadStore.get(thread.id);
    assert.ok(after, 'thread should still exist after soft delete');
    assert.ok(after.deletedAt, 'deletedAt should be set');
  });

  it('soft-deleted threads are excluded from GET /api/threads list', async () => {
    const t1 = threadStore.create('alice', 'Active Thread');
    const t2 = threadStore.create('alice', 'Deleted Thread');
    threadStore.softDelete(t2.id);

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads',
      headers: { 'x-agent-studio-user': 'alice' },
    });
    const body = JSON.parse(res.body);
    const ids = body.threads.map((t) => t.id);
    assert.ok(ids.includes(t1.id), 'active thread should be listed');
    assert.ok(!ids.includes(t2.id), 'soft-deleted thread should not be listed');
  });

  it('POST /api/threads/:id/restore restores a soft-deleted thread', async () => {
    const thread = threadStore.create('alice', 'Restore Me');
    threadStore.softDelete(thread.id);
    assert.ok(threadStore.get(thread.id).deletedAt, 'precondition: should be soft-deleted');

    const res = await app.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/restore`,
    });
    assert.equal(res.statusCode, 200);

    const restored = threadStore.get(thread.id);
    assert.ok(!restored.deletedAt, 'deletedAt should be cleared after restore');
  });

  it('POST /api/threads/:id/restore rejects concierge threads (R17 failure-mode audit)', async () => {
    // Concierge carrier threads are canonicalized by /api/concierge/thread.
    // Generic trash restore must not revive a stale concierge carrier and create a
    // second live concierge thread for the same user.
    const concierge = threadStore.create('alice', 'Concierge Restore Blocked');
    threadStore.updateThreadKind(concierge.id, 'concierge');
    threadStore.softDelete(concierge.id);

    const res = await app.inject({
      method: 'POST',
      url: `/api/threads/${concierge.id}/restore`,
    });
    assert.equal(res.statusCode, 400);

    const after = threadStore.get(concierge.id);
    assert.ok(after.deletedAt, 'concierge thread should remain soft-deleted after rejected restore');
  });

  it('POST /api/threads/:id/restore returns 400 for non-deleted thread', async () => {
    const thread = threadStore.create('alice', 'Not Deleted');

    const res = await app.inject({
      method: 'POST',
      url: `/api/threads/${thread.id}/restore`,
    });
    assert.equal(res.statusCode, 400);
  });

  it('POST /api/threads/:id/restore returns 404 for nonexistent thread', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/threads/nonexistent-id/restore',
    });
    assert.equal(res.statusCode, 404);
  });

  it('GET /api/threads?deleted=true lists only soft-deleted threads', async () => {
    threadStore.create('alice', 'Active');
    const t2 = threadStore.create('alice', 'Trashed 1');
    const t3 = threadStore.create('alice', 'Trashed 2');
    threadStore.softDelete(t2.id);
    threadStore.softDelete(t3.id);

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?deleted=true',
      headers: { 'x-agent-studio-user': 'alice' },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    assert.equal(body.threads.length, 2);
    const titles = body.threads.map((t) => t.title);
    assert.ok(titles.includes('Trashed 1'));
    assert.ok(titles.includes('Trashed 2'));
  });

  it('GET /api/threads?deleted=true excludes soft-deleted concierge thread by default (R17 P2)', async () => {
    // Regression: the deleted branch returned before the concierge filter, so a soft-deleted
    // concierge thread appeared in the trash view. After restore + getOrCreate creates a
    // replacement, two live concierge threads could exist for the same user.
    const normal = threadStore.create('alice', 'Normal Trashed');
    const concierge = threadStore.create('alice', 'Concierge Thread');
    threadStore.updateThreadKind(concierge.id, 'concierge');
    threadStore.softDelete(normal.id);
    threadStore.softDelete(concierge.id);

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?deleted=true',
      headers: { 'x-agent-studio-user': 'alice' },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const ids = body.threads.map((t) => t.id);
    assert.ok(ids.includes(normal.id), 'normal trashed thread should be visible');
    assert.ok(!ids.includes(concierge.id), 'concierge thread must NOT appear in trash by default');
  });

  it('GET /api/threads?deleted=true&includeConcierge=true surfaces soft-deleted concierge thread (R17 P2)', async () => {
    const concierge = threadStore.create('alice', 'Concierge Trashed');
    threadStore.updateThreadKind(concierge.id, 'concierge');
    threadStore.softDelete(concierge.id);

    const res = await app.inject({
      method: 'GET',
      url: '/api/threads?deleted=true&includeConcierge=true',
      headers: { 'x-agent-studio-user': 'alice' },
    });
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(res.body);
    const ids = body.threads.map((t) => t.id);
    assert.ok(ids.includes(concierge.id), 'concierge thread must be visible with includeConcierge=true');
  });

  it('PATCH /api/threads/:id returns 404 for soft-deleted thread (P1 fix)', async () => {
    const thread = threadStore.create('alice', 'Deleted Thread');
    threadStore.softDelete(thread.id);

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/threads/${thread.id}`,
      payload: { title: 'Should Not Work' },
    });
    assert.equal(res.statusCode, 404, 'PATCH on soft-deleted thread should return 404');
    // Title should NOT have changed
    const after = threadStore.get(thread.id);
    assert.equal(after.title, 'Deleted Thread', 'title should not be modified');
  });

  it('soft-deleted thread cannot be double-deleted', async () => {
    const thread = threadStore.create('alice', 'Already Deleted');
    threadStore.softDelete(thread.id);

    const res = await app.inject({
      method: 'DELETE',
      url: `/api/threads/${thread.id}`,
    });
    assert.equal(res.statusCode, 400, 'double soft-delete should fail');
  });

  it('DELETE /api/threads/default still rejects', async () => {
    const res = await app.inject({
      method: 'DELETE',
      url: '/api/threads/default',
    });
    assert.equal(res.statusCode, 400);
  });
});

describe('GET /api/messages with threadId', () => {
  let app;
  let messageStore;

  beforeEach(async () => {
    const { MessageStore } = await import('../dist/domains/agents/services/stores/ports/MessageStore.js');
    const { InvocationRegistry } = await import(
      '../dist/domains/agents/services/agents/invocation/InvocationRegistry.js'
    );
    const { ThreadStore } = await import('../dist/domains/agents/services/stores/ports/ThreadStore.js');
    const { messagesRoutes } = await import('../dist/routes/messages.js');

    messageStore = new MessageStore();
    app = Fastify();
    await app.register(messagesRoutes, {
      registry: new InvocationRegistry(),
      messageStore,
      socketManager: { broadcastAgentMessage: () => {} },
      threadStore: new ThreadStore(),
    });
    await app.ready();
  });

  afterEach(async () => {
    if (app) await app.close();
  });

  it('returns only messages for the specified thread', async () => {
    messageStore.append({
      userId: 'default-user',
      agentId: null,
      content: 'thread-a msg',
      mentions: [],
      timestamp: 1000,
      threadId: 'thread-a',
    });
    messageStore.append({
      userId: 'default-user',
      agentId: null,
      content: 'thread-b msg',
      mentions: [],
      timestamp: 2000,
      threadId: 'thread-b',
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/messages?threadId=thread-a',
    });
    const body = JSON.parse(res.body);
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].content, 'thread-a msg');
  });

  it('thread query filters by userId (regression: cross-user leak)', async () => {
    messageStore.append({
      userId: 'alice',
      agentId: null,
      content: 'alice in thread',
      mentions: [],
      timestamp: 1000,
      threadId: 'shared-thread',
    });
    messageStore.append({
      userId: 'bob',
      agentId: null,
      content: 'bob in thread',
      mentions: [],
      timestamp: 2000,
      threadId: 'shared-thread',
    });

    const res = await app.inject({
      method: 'GET',
      url: '/api/messages?threadId=shared-thread',
      headers: { 'x-agent-studio-user': 'alice' },
    });
    const body = JSON.parse(res.body);
    assert.equal(body.messages.length, 1);
    assert.equal(body.messages[0].content, 'alice in thread');
  });

  it('thread-scoped pagination with before cursor', async () => {
    for (let i = 0; i < 5; i++) {
      messageStore.append({
        userId: 'default-user',
        agentId: null,
        content: `t-msg ${i}`,
        mentions: [],
        timestamp: 1000 + i * 100,
        threadId: 'paginated-thread',
      });
    }

    const res = await app.inject({
      method: 'GET',
      url: '/api/messages?threadId=paginated-thread&before=1300&limit=10',
    });
    const body = JSON.parse(res.body);
    assert.equal(body.messages.length, 3);
    assert.equal(body.messages[0].content, 't-msg 0');
    assert.equal(body.messages[2].content, 't-msg 2');
  });
});
