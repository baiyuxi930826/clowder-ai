# Review Request: F240 Atlas + Grok 4.5 开源共建 Agent

Review-Target-ID: f240
Branch: feat/forge-oss-maintainer
Reviewer model: Grok CLI `luccc-grok-4.5`

## What

为 Clowder AI 新增独立的 `oss-maintainer` / `Atlas（开源共建）` Agent，并把 Grok CLI 作为一等 `AgentService` provider 接入。

- 新增 `grok` client、registry 路由、streaming event parser 与 `GrokAgentService`。
- prompt 只通过 0600 临时文件传递；固定模型/stream flags；隔离 `GROK_HOME`；剥离 GitHub/SSH 环境变量；异常、timeout、cancel、缺失 end 全部 fail closed。
- 新增 Atlas identity、roster、aliases、独立 session chain、Mission Hub self-claim disabled，且不成为 lead/reviewer。
- 恢复并升级 F116 `opensource-ops` Skill：1 主 + 1 备项目、6–8 周投入、WIP≤2、优先 L2/L3、公开写操作必须 operator 批准。
- Agent 模板 API 会从匹配 role 的 default variant 解析创建预设，UI 选择 Atlas 后自动填入 `oss-maintainer`、Grok CLI、`luccc-grok-4.5`、aliases、预算与限制。
- 新增生产环境变量和 release contract，线上凭据目录不进入 git。

## Why

operator 希望把既有 Grok 开源贡献会话沉淀为能长期运行的独立 Agent，但原会话倾向于批量寻找小 bug，产生数量却没有形成 merge、maintainer adoption 或子系统所有权。F240 的目标是把工作重心切到 maintainer-aligned 的重要功能、基础设施、eval、benchmark 和长期协作闭环。

## Original Requirements

> 把这个会话里面涉及到的能力和任务目标、流程、操作，在 clowder-ai 项目里给一个 agent 复用，让他持续完成 AI 相关开源项目贡献。
>
> 之前几次更像是找小 bug，希望能做更重要的贡献。
>
> 可以单独设计一个 agent，和目前的 agent 不冲突。
>
> 模型使用 Grok CLI 下的 Grok 4.5。
>
> 最终目标是在线上进行部署和落地。

- 来源：operator 当前任务与 `feature-discussions/2026-07-18-f240-forge-grok-design/README.md`
- 请以“是否真正形成独立、高影响、可持续且受控的贡献通道”判断，不要以新增文件数或 Issue/PR 数量判断。

## Tradeoff

- 没有把 Atlas 做成 Ethan/Owen variant，因为那会混用 identity、session 与 review 语义。
- 没有用一个巨型 `AGENT.md` 替代 provider；Grok 的 flags、resume 和 event protocol 与现有 provider 不同。
- 没有复制第二份 `.grok/skills`；Grok CLI 0.2.93 能读取 repo 内 `.claude/skills`，F116 继续作为唯一流程真相源。
- 公开 GitHub 写操作没有自动化，默认停在 draft + evidence packet；这次 review 和部署均不包含 push/PR 创建。

## Architecture Ownership

Architecture cells: `identity-session`, `bubble-pipeline`
Map delta: none
Why: identity/roster/session 使用现有动态 catalog 边界；Grok 事件映射使用现有 provider-to-bubble normalization 边界；没有新 Store/Queue/Router/Adapter/Dispatcher/Binding。

请 reviewer 检查：

- diff 是否与 `Map delta: none` 一致；
- provider 是否真正 fail closed，是否可能多发 terminal error/done；
- prompt/credential 是否可能进入 argv、日志、repo 或继承到不可信子进程；
- user cli args 是否还能覆盖 prompt/model/resume/cwd/output format；
- Atlas 是否可能成为默认 lead/reviewer、自领普通任务或自审；
- 模板 API 的 default variant 映射是否会破坏其他模板/自定义创建流程；
- `opensource-ops` 是否真的抵抗数量 KPI、小 bug 农场、多项目铺开和未授权公开写操作。

## Open Questions

### 技术 OQ

- Grok CLI 未来增加 tool lifecycle events 时，未知事件目前被忽略是否仍是正确 fail-safe？
- role template 创建预设由 API 从 default variant 解析，是否需要后续抽成共享 resolver，避免 route 内结构类型重复？
- production `GROK_HOME` 与 CLI binary 分离是否需要额外 health endpoint，还是 service-user real probe 已足够？

### 价值 OQ

- 1 主 + 1 备、6–8 周、WIP≤2 是否足够阻止贡献退化为数量游戏？
- 还需要什么 adoption/ownership 指标，才能更早识别“代码很多但 maintainer 不需要”？

## Next Action

请做只读代码审查，按 P1/P2/P3 列出可复现问题，优先验证协议、安全边界、catalog 兼容和 Atlas 策略约束。最后必须给出 `LGTM` 或 `CHANGES_REQUIRED`，并解释 release blocker。

## Review Sandbox

- Path: `D:\ai\clowder-ai-forge-oss`
- Mode: read-only review；禁止修改文件、git add/commit/push、gh 写操作
- Optional ports: Web 33303 / API 33304（当前未启动；浏览器验收已完成）

## 自检证据

### Spec 合规

- F240 spec、design gate、implementation plan 和 ROADMAP 已建立。
- `agent-template.json` 保留现有四名 Agent，新增唯一 `oss-maintainer`，非 lead/reviewer，self-claim disabled。
- Grok model 使用本机真实 catalog ID `luccc-grok-4.5`；new/resume/event protocol 已在本机 CLI 0.2.93 实探。
- 公开 Issue/评论/push/PR 为 operator approval boundary；当前没有执行任何公网 GitHub 写操作。
- 根目录 artifact guard 为空；原始 dirty main worktree 未被修改。

### 测试结果

已通过：

```text
Grok provider/parser/config/client/skill/contract focused tests: passed
node --test packages/api/test/agents-routes-runtime-catalog.test.js (new template preset test passed)
pnpm --dir packages/web exec vitest run src/components/__tests__/hub-agent-editor.test.tsx -t "applies a template default variant preset when creating Atlas": passed
pnpm --filter @agent-studio/api build: passed
pnpm --dir packages/web build: passed
pnpm build: passed (shared/api/mcp/web)
pnpm check:features: passed (241 features)
pnpm check:skills:manifest: passed (46 skills; 5 pre-existing MCP advisory warnings)
pnpm check:skills:surfaces: passed
pnpm check:production-release: passed
git diff --check: passed
targeted Biome diagnostic-level=error: passed
```

Windows 环境已知不能作为 release blocker 的基线/环境失败：

- 全仓 `pnpm check` 会因 untouched files 的 CRLF 报数千 formatting errors。
- `check:sop-definitions` 在 Windows `spawnSync pnpm ENOENT`。
- start-profile/pre-merge 脚本依赖 WSL `/bin/bash`，本机缺失。
- API runtime catalog 全文件定向执行有一个既有 bootstrap seed 隔离失败；本次新增的 default variant preset test 通过。

这些门将在 Linux 生产候选 release 中重新执行；未通过前不切换 `current`。

### 浏览器验证

在本地 memory API 33304 + Next 33303 实测：

- 设置 → 成员管理 → 添加成员可见 `Atlas` 模板。
- 点击 Atlas 后显示 `Client = Grok CLI`、`Model = luccc-grok-4.5`。
- aliases 为 `@atlas/@oss/@maintainer/@oss-maintainer/@开源/@开源共建`。
- 上下文预算为 180000/160000/200/100000，Session Chain=true。
- caution、strengths 和 L2/L3/公开审批语义进入表单。
- 未点击保存，未污染本地 runtime catalog。

### 关键文件

- `packages/api/src/domains/agents/services/agents/providers/GrokAgentService.ts`
- `packages/api/src/domains/agents/services/agents/providers/grok-event-transform.ts`
- `packages/api/src/routes/agents.ts`
- `agent-template.json`
- `agent-studio-skills/opensource-ops/SKILL.md`
- `docs/features/F240-forge-grok-opensource-agent.md`

