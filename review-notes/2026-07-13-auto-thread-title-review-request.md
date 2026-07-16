# Review Request: 会话自动命名

Review-Target-ID: auto-thread-title
Branch: feat/auto-thread-title-polish

## What
新增会话侧边栏「自动重命名」动作和后端 `POST /api/threads/:id/auto-title` 候选生成接口。

- 前端菜单：非 default thread 的更多菜单显示「自动重命名」，点击后询问命名提示词，pending 时禁用重复点击。
- 候选确认：生成结果先显示在可编辑弹窗里；用户点击「应用名称」后才写入对话标题。
- 后端生成接口：读取 thread 消息，过滤 deleted/tombstoned/blank 内容，只返回简短标题候选，不持久化、不刷新 thread evidence index。
- 标题应用：继续复用现有 `PATCH /api/threads/:id` 持久化路径，写入成功后刷新 thread evidence index。
- 生成策略：默认走本地可控抽取，提示词会影响候选排序并支持「不要/避免」类负向约束；「继续/好的」等低信息消息不会压过 agent 上下文；预留 `autoTitleGenerator` 注入点给后续模型生成。

## Why
当前会话标题只能手动改或由首条消息截断，长任务/协作任务很容易不可检索。本次把“根据会话内容生成名称”做成显式用户动作，不塞进发消息路径，避免延迟和不可控成本影响常规发送。

## Original Requirements
> mission: 会话命名功能
> Andy 建议在「重命名对话」附近新增智能命名入口，生成中有 loading，成功 toast。
> Owen 建议新增服务端 `POST /api/threads/:id/auto-title`，复用标题持久化和索引刷新。
> Nora 收尾核对指出：前端必须补齐“生成候选、可编辑、应用名称”二段确认，否则会有一键覆盖风险。

- 来源：当前 thread dispatch context / teammate notes
- 请对照上面的摘录判断交付物是否解决了 operator 的问题。

## Tradeoff
没有直接接 LLM。原因：仓库现有 `AbstractiveSummaryClient` 属于 F102 摘要压缩管道，受 `F102_ABSTRACTIVE` 和记忆服务配置约束，不适合作为 thread route 的通用依赖。本 PR 先落稳定 API 合约、持久化路径和可插拔生成点；接模型时只需要实现 `autoTitleGenerator`。

## Architecture Ownership
Architecture cell: thread-management
Map delta: none
Why: 只扩展现有 thread route/sidebar 行为，复用 `messageStore.getByThread` 生成候选、复用 `threadStore.updateTitle` + `indexBuilder` 的 PATCH 持久化路径，未新增 Store/Queue/Router/Adapter/Dispatcher/Binding。

请 reviewer 检查：
- diff 是否与 `Map delta` 一致
- 是否新建了并行 `Store` / `Queue` / `Router` / `Adapter` / `Dispatcher` / `Binding`
- `autoTitleGenerator` 扩展点是否放在 route options 合理，是否需要改名或迁移到 service 层

## Open Questions

### 技术 OQ
- 默认本地抽取是否足够配得上 UI 文案「自动重命名」，还是应改成「自动命名」/「建议名称」以降低模型预期？
- 负向提示词解析现在是轻量启发式，是否有过度拟合风险？
- `autoTitleGenerator` 注入点是否应在本 PR 直接接入一个正式模型 provider，还是等后续单独接入？

### 价值 OQ
无。当前实现可回滚，且保留手动重命名兜底。

## Next Action
请 Owen 做代码 review，重点看后端候选生成是否真正无持久化副作用、PATCH 应用/索引刷新路径、提示词排序语义、前端 pending/error 状态，以及是否接受“默认本地抽取 + 后续模型扩展点”的边界。

## Review Sandbox
- Path: `/tmp/agent-studio-review/auto-thread-title/owen`
- Start Command: `pnpm review:start`（或等价 review 沙盒命令）
- Ports: reviewer 启动时分配，禁止 3003/3004/3011/3012/4111

## 自检证据

### Spec 合规
- 非 default thread 新增自动命名入口：已实现并测试。
- 服务端基于 thread messages 生成标题候选且不持久化：已实现并测试。
- 应用候选时复用 PATCH 标题持久化和 evidence index dirty/flush：已实现并测试。
- 前端生成候选后显示可编辑确认弹窗，应用前不更新本地标题：已实现并测试。
- 空/不可用消息不覆盖原标题：已测试。
- 生成器结果清洗、提示词正负约束：已测试。
- 用户最新消息只有「继续」时，自动命名会使用 agent 上下文而不是命名为「继续」：已测试。
- 设计稿对照：`find designs -name '*.pen' | rg -i 'title|thread|rename|会话|命名'` 返回 `find: 'designs': No such file or directory`；有 UI 改动但无 .pen，跳过对照。
- Artifact hygiene：根目录媒体/设计工件检查为空。
- Hotfix / fallback 机械检查：`scripts/check-hotfix-pattern.mjs`、`scripts/check-fallback-layers.mjs` 在当前 worktree 不存在，未作为放行证据。

### 测试结果
通过：

```bash
pnpm --dir packages/shared build
pnpm --dir packages/api exec tsc --noEmit --pretty false
./node_modules/.bin/tsc --pretty false --extendedDiagnostics  # cwd=packages/api
node --test --test-name-pattern "auto-title" packages/api/test/threads-endpoint.test.js
pnpm --dir packages/web exec vitest run src/components/ThreadSidebar/__tests__/thread-sidebar-auto-title.test.tsx
git diff --check
```

本轮新增验证（2026-07-16）：

```bash
pnpm --filter @agent-studio/api run build
pnpm --filter @agent-studio/api exec node ./scripts/run-node-test-suite.mjs test/threads-endpoint.test.js
pnpm --filter @agent-studio/web exec vitest run src/components/ThreadSidebar/__tests__/thread-sidebar-auto-title.test.tsx
pnpm --filter @agent-studio/web exec tsc --noEmit
pnpm biome check packages/api/src/routes/threads.ts packages/api/test/threads-endpoint.test.js packages/web/src/components/ThreadSidebar/ThreadSidebar.tsx packages/web/src/components/ThreadSidebar/__tests__/thread-sidebar-auto-title.test.tsx --max-diagnostics=120
git diff --check
```

说明：Biome changed-file check exit 0，但仍报告 `threads.ts` / `ThreadSidebar.tsx` 既有复杂度、非空断言和删除弹窗 a11y warnings；本轮新增格式错误已修复。

说明：`pnpm --dir packages/api exec tsc --pretty false` 曾在本机被 SIGTERM 杀掉；随后在 `packages/api` 下直接执行 `./node_modules/.bin/tsc --pretty false --extendedDiagnostics` 成功，耗时 154.30s，峰值内存约 1354415K，并更新了 `dist` 供 node test 使用。

已知未作为放行证据：

```bash
pnpm --dir packages/web test
```

上一轮全量 web test 存在仓库既有失败（F190 visual contract、message navigator colors、preview URL wording、mission-control、global CSS line limit 等），本 PR 新增的 `thread-sidebar-auto-title.test.tsx` 在全量和定向中均通过。未启动浏览器截图；请 reviewer 需要视觉确认时在 review sandbox 中打开侧边栏菜单实测。

### 浏览器验证尝试

已尝试：

```bash
AGENT_STUDIO_ALLOW_NON_SANDBOX_REVIEW=1 pnpm review:start --web-port=3201 --api-port=3202 -- --quick
agent_studio_preview_open(port=3201, path="/", worktreeId="agent-studio-auto-thread-title")
curl --max-time 10 http://localhost:3201/
```

结果：
- memory API 3202 启动成功。
- Hub Browser Preview 打开 `localhost:3201` 成功。
- Next dev 首次编译 `/` 超过 2 分钟未完成，`curl --max-time 10` 返回 `web=000`，因此没有拿到可用页面截图。
- review server 已 Ctrl+C 停止，API graceful shutdown 完成。

结论：浏览器视觉验证未闭环，不能作为通过证据。Reviewer 若要求前端视觉放行，需要在 review sandbox 复测侧边栏更多菜单。

### 相关文档
- Feature: 会话命名功能（当前 dispatch mission）
- Plan/ADR: 无正式 spec/ADR
