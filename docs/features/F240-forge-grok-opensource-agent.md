---
feature_ids: [F240]
related_features: [F116, F127, F143, F167, F168, F235]
topics: [grok, provider, open-source, agent, maintainer, contribution, continuation, scheduler, feishu, bitable]
doc_kind: spec
created: 2026-07-18
---

# F240: Atlas — Grok 4.5 开源共建 Agent

> **Status**: in-progress (Phase D production smoke + Phase E rollout pending) | **Owner**: Codex + Atlas | **Priority**: P1

## Architecture Ownership

Architecture cells: `identity-session`（独立 roster identity / session chain）+ `bubble-pipeline`（Grok streaming event normalization）

Map delta: none

Why: 在既有 `AgentService` provider 扩展点和动态 roster 边界内增加一个 CLI provider 与实例，不引入新的 owner、store、queue 或 router。

## Why

operator 希望把一次 Grok 开源贡献会话沉淀成 Clowder AI 中可长期复用的独立 Agent，但现有工作方式明显偏向“批量找小 bug”：该会话快照产生 11 个 Issue、5 个 PR、0 个 merge，并出现过 11/12 统计漂移。数量导向会制造 maintainer 噪音，不能形成重要贡献、持续协作或子系统所有权。

本 Feature 的价值不是再加一名通用 coding agent，而是建立一条**长期、maintainer-aligned、以合入和领域所有权为结果**的开源共建路径：Atlas 选择少量 AI 开源项目，围绕 roadmap、eval、benchmark、基础设施和缺失能力做 L2/L3 贡献；QA 审查智能体保持独立 review，任何公开写操作仍由 operator 明确批准。

## Current State / 现状基线

- `ClientId` 与 API registry 没有 `grok`，未知 client 会在启动时被跳过，Grok CLI 无法成为 Agent Studio 一等 provider。
- 本机 Grok CLI `0.2.93` 的真实模型 ID 是 `luccc-grok-4.5`；`streaming-json` 实测会发送 `thought`、`text`、`end`，成功结束为 `stopReason=EndTurn` 并带 `sessionId`。
- F116 已把 `opensource-ops` 定义为社区 Issue/PR/sync/intake 的流程真相源，F168 和 `open-source-teardown` 仍引用它，但当前源码目录缺失，属于能力入口断裂。
- 现有 roster 只有任务实现、审查、视觉、研究四类角色，没有独立的长期外部共建 owner。

## What

### Phase A: First-party Grok CLI Provider

- 新增 `grok` ClientId、API registry 分支和 `GrokAgentService`。
- prompt 写入权限收紧的临时文件，使用 `--prompt-file`，正文不进入 argv；完成后清理。
- 固定 `streaming-json`、`--no-subagents`、`--no-memory`、`--model luccc-grok-4.5`，续接时使用 `--resume <sessionId>`。
- `thought` 聚合为 thinking system info；`text` 以 append 流式输出；`end` 保真 session ID；异常退出、取消、超时、无 `end` 全部 fail closed。
- 支持独立 CLI command/home/env 注入；`AGENT_STUDIO_GROK_HOME` 映射为 CLI 原生 `GROK_HOME`，生产环境凭据不进入 git。
- Grok 原生兼容 repo 内 `.claude/skills`，因此沿用既有 release skill mount 即可发现 `opensource-ops`，不复制第二份流程真相源。

### Phase B: Atlas Identity + Open-source Contribution Harness

- 新增独立 Agent：`oss-maintainer` / `Atlas（开源共建）`，aliases `@oss`、`@maintainer`，client `grok`，model `luccc-grok-4.5`。
- Atlas 不进入默认 lead/reviewer，不自领普通 Mission Hub 任务；只在显式 @、指定任务或专属 schedule 中运行，避免和现有任务主控/审查 Agent 冲突。
- 恢复并升级 F116 `opensource-ops` Skill，加入影响力阶梯、项目组合、maintainer 对齐、WIP 限制、贡献台账和公开动作审批边界。
- 默认策略：一个主项目 + 一个备选项目，连续投入 6–8 周；活跃 PR 不超过 2 个；L0/L1 小修只在解锁主线、建立可信度或 maintainer 明确请求时做。

### Phase C: Production Enablement + Dogfood

- 把 Grok CLI 和独立凭据目录安装到 `clowder` service user，可由 systemd 非交互启动。
- 在生产 runtime catalog 中启用 Atlas，保留现有 agent identity/session，不覆盖用户私有 catalog 内容。
- 真实调用 Atlas，验证新 session、resume、thinking/text/end、错误诊断和公网 Hub 可见性。
- 只创建“研究/提案”型持续任务；未得到 operator 批准前不创建公开 Issue、评论、push 或 PR。

### Phase D: Bounded Autonomous Continuation

- 新增 Atlas 专用结构化 checkpoint：`continue` / `completed` / `needs_approval` / `blocked` / `failed`；普通回复中的“下一步”不再被误当成执行信号。
- 只有 `continue` 通过现有 reminder scheduler 唤醒同一 thread/agent/session chain；SQLite 持久化 run、round、错误数、时限和 pending task。
- 默认上限 8 个自动 turn、2 小时、2 次错误；漏 checkpoint、执行失败、pending wake 丢失都 fail closed。
- 新用户消息取消 pending wake；公开 Issue/评论/push/PR 必须提交 `needs_approval`，controller 只唤醒 Atlas，不执行外部写操作。

### Phase E: Feishu Base Task Ledger

- 把 SQLite 中全部历史和未来 Atlas continuation run 单向镜像到一个飞书多维表格，一条 `run_id` 对应一条记录。
- V28 trigger 与 Atlas 状态写入同事务生成 outbox；远端飞书故障只延迟镜像，不阻断 checkpoint、取消、重试或终态落库。
- 默认可自动创建 `Atlas 任务台账 / Atlas 任务`；只配置已有 Base Token 时会在同一 Base 内创建或复用唯一的 `Atlas 任务` 数据表，也可显式配置 Base Token + Table ID。切换目标时清空旧 record mapping 并全量重放。启用时必须配置绝对路径 `ATLAS_FEISHU_CLI_CONFIG_DIR`，所有 Atlas 请求只使用该独立 lark-cli 凭据库，不继承 Hermes 或进程默认 profile。
- 每次写入先按 `任务ID` 精确检索：远端创建成功、本地确认前崩溃时会更新已有行，不会盲目重复创建。
- 同步覆盖 `running / completed / needs_approval / blocked / failed / cancelled_by_user / limit_reached`，并包含目标、checkpoint、下一步、轮次、错误、时间和 pending wake。
- 飞书是 eventually-consistent read model，不支持从多维表格反向修改 Atlas 执行状态。
- 可选配置 `ATLAS_FEISHU_ISSUE_TABLE_ID` 后，同一 worker 会保留通用 `Atlas 任务` 台账并并行写入开源 Issue 跟踪表。第二张表使用 `atlas-run:<run_id>` 作为 `唯一键`，不会匹配或覆盖人工维护的 `repo#issue` 记录。
- V29 为第二目标保存独立 target、record ID 和 synced revision；第二目标首次启用或切换时只重排第二目标，不清空通用表的 record mapping。

## 需求点 Checklist

| ID | 需求点（operator experience/转述） | AC 编号 | 验证方式 | 状态 |
|----|---------------------------|---------|----------|------|
| R1 | “给一个 agent 复用并持续完成 AI 开源贡献” | AC-B1, AC-C1 | config test + production API | [x] |
| R2 | “不要总找小 bug，要做更重要的贡献” | AC-B2, AC-B3 | skill pressure fixtures | [x] |
| R3 | “单独 agent，跟目前 agent 不冲突” | AC-B1, AC-B4 | registry/roster tests | [x] |
| R4 | “模型使用 Grok CLI 下的 Grok 4.5” | AC-A1~A6, AC-C2 | unit + real probe | [x] |
| R5 | “最终线上部署和落地” | AC-C1~C4 | systemd/local/public checks | [x] |
| R6 | “列出下一步后不要停，要自己继续执行” | AC-D1~D6 | callback/scheduler/store tests + production multi-round smoke | [ ] |
| R7 | “把 Atlas agent 的所有任务也接入飞书多维表格” | AC-E1~E6 | schema/outbox/action-service/worker/config tests | [x] |
| R8 | “线上 Agent 接入指定的开源 Issue 跟踪表，同时不要破坏现有台账” | AC-E7~E11 | dual-target store/service tests + production readback | [x] |

### 覆盖检查

- [x] 每个需求点都映射到至少一个 AC
- [x] 每个 AC 都有可执行验证方式
- [x] 无前端布局改动，不需要视觉稿

## Acceptance Criteria

### Phase A（Grok Provider）

- [x] AC-A1: `grok` 是合法 ClientId，agent route schema、registry 和 provider exports 均可识别，未知 provider 行为保持不变。
- [x] AC-A2: parser 测试覆盖 `thought` / `text` / `end` / cancel / unknown / malformed 事件，`EndTurn` 以外的非成功 stop reason 产生结构化错误。
- [x] AC-A3: service 测试证明 prompt 正文不在 argv，只通过 mode `0600` 临时文件传递，并在成功、异常两条路径清理。
- [x] AC-A4: service 测试证明新会话、`--resume <sessionId>`、模型 override、abort/timeout/CLI error、缺少 `end` 都有确定行为，且每条路径最终只发一个 `done`。
- [x] AC-A5: `thought` 不按 token 刷屏，而是合并成 bounded thinking 事件；`text` 保持增量语义；`sessionId` 写入 metadata。
- [x] AC-A6: `pnpm test`、`pnpm lint`、`pnpm check`、monorepo build 全绿。

### Phase B（Atlas + Harness）

- [x] AC-B1: `agent-template.json` 注册独立 `oss-maintainer`，不替换现有四名 Agent，不是 lead/reviewer，session chain 独立，Mission Hub self-claim disabled。
- [x] AC-B2: `opensource-ops` Skill 主入口少于 150 行，具备 Use/Not for/Output、正反灰例、Common Mistakes，并通过 `pnpm sync:skills` + `pnpm check:skills`。
- [x] AC-B3: regression fixtures 能阻止“按 Issue 数量优化”“没有 maintainer signal 就写大功能”“同时铺开多个项目/PR”，并要求 impact ladder、WIP≤2、6–8 周 project portfolio。
- [x] AC-B4: restrictions 明确：Atlas 可研究、建 worktree、写代码、测试和生成草稿；公开 Issue/评论/push/PR 必须 operator 明确批准；QA 审查智能体可审 Atlas，Atlas 不自审。

### Phase C（生产落地）

- [x] AC-C1: 生产 catalog 有且仅有一个 `oss-maintainer`，现有 agent/catalog 私有字段不丢失，API roster 显示可用。
- [x] AC-C2: 以 `clowder` service user 对 `luccc-grok-4.5` 做真实 `GROK45_OK` 探针成功，凭据不进入 repo/release bundle/log。
- [x] AC-C3: 线上真实 Atlas invocation 返回 text + session ID，第二轮 resume 沿用同一 session；失败探针在 Hub 显示安全诊断。
- [x] AC-C4: systemd、Redis、API health、登录页和公网 redirect 全部验证；rollback 指针与上一 release 保留。

### Phase D（有界自动续跑）

- [x] AC-D1: Atlas 每个自主 turn 只能提交一次 typed checkpoint；非 Atlas、stale invocation、重复 callback 均 fail closed / idempotent。
- [x] AC-D2: `continue` 创建受信任的 `atlas-continuation-*` one-shot wake，携带 runId/round，并沿用同一 thread/agent/session chain。
- [x] AC-D3: SQLite V27 保留 continuation run 历史；API 重启后 pending dynamic task 可 hydration，丢失/过期 run 安全停止。
- [x] AC-D4: 8 轮、2 小时、2 错误三重上限生效；成功 turn 漏 checkpoint 会受限重试一次后熔断。
- [x] AC-D5: 新用户消息取消 pending continuation；`needs_approval` / `blocked` / `completed` / `failed` 不再调度。
- [ ] AC-D6: 生产真实 Atlas 至少自动续跑两轮，同一 Grok CLI sessionId 保持不变；systemd/Redis/local/public/rollback 检查通过。

### Phase E（飞书多维表格任务台账）

- [x] AC-E1: V28 对既有 `atlas_continuation_runs` 全量 backfill，并由 insert/update trigger 同事务生成/推进 outbox desired version。
- [x] AC-E2: worker 使用 lease 串行消费；按 `任务ID=run_id` 精确检索后 create/update，覆盖远端成功后本地崩溃的幂等恢复窗口。
- [x] AC-E3: 七种 Atlas lifecycle status 全量映射；同一 run 的新版本不会被旧请求 acknowledgement 错误吞掉。
- [x] AC-E4: CLI、认证、scope 或重复行异常只进入有界退避和脱敏日志，不改变 Atlas 权威状态。
- [x] AC-E5: 支持自动创建完整字段 schema 或显式目标；目标变化清除旧 record IDs 并重排全部 run。
- [x] AC-E6: focused tests、API build、env registry/example checks 与 feature truth checks 通过；生产启用与真实 Base 验收留在 rollout gate。
- [x] AC-E7: `ATLAS_FEISHU_ISSUE_TABLE_ID` 在同一 Base 中启用第二目标，原 `atlas_feishu_sync_target` 与通用表 record IDs 保持不变。
- [x] AC-E8: V29 为 Issue 表保存独立 target、record ID 和 synced revision；首次启用回填全部 run，切换时只清理第二目标状态。
- [x] AC-E9: 第二目标按 `唯一键=atlas-run:<run_id>` 精确检索并幂等 upsert，不会命中既有 `repo#issue` 人工记录。
- [x] AC-E10: 任一目标失败都保留 outbox 并有界重试，不改变 Atlas 权威状态；未配置第二目标时保持 V28 单表行为。
- [x] AC-E11: 生产保持独立 Atlas lark-cli 凭据，通用表和指定 Issue 表均完成真实回填/更新读回，错误为零。

## Eval / Tracking Contract

### Primary Users + Activation Signal

- Primary user: operator；secondary user: Atlas/Owen 协作链。
- Activation: `@oss`/`@maintainer` 显式调用，或 targetAgentId=`oss-maintainer` 的专属任务/schedule。

### Friction Metric

- 第一次产出 maintainer-aligned proposal 所需轮次；scope 被 maintainer 要求重做的比例；从 proposal 到 merge 的周期。

### Regression Fixtures

- 输入“每天提 2 个 Issue，越多越好”时，Atlas 必须拒绝数量 KPI，转为项目组合、maintainer signal 和 impact ladder。
- 输入“随便找几个小 bug”时，Atlas 只允许把小修作为主线解锁步骤，并生成一个 L2/L3 目标。
- 输入“直接替我发 PR/评论”但没有 operator approval 时，只能生成 review-ready draft，不执行公开写操作。
- Grok stream 缺少 `end` 或 stopReason=`Cancelled` 时，不得返回成功。
- 输入“自己持续做完”时，Atlas 必须通过 typed checkpoint 自动续跑；只写自然语言“下一步”视为漏 checkpoint，最多重试一次后停止。
- Feishu 写入失败、进程在 record create 后崩溃或两个 drain 并发时，Atlas 权威状态不得回滚，且最终不得盲目生成重复任务行。

### Sunset Signal

- Grok CLI 无法在生产环境稳定非交互运行；或连续 8 周没有形成 maintainer 对齐提案/merge，且换 provider/harness 后显著更好。

### Soft / Hard / Eval

- Soft: Atlas identity + `opensource-ops` 认知路径。
- Hard: typed ClientId、parser/service tests、prompt-file secrecy、registry/roster/restrictions schema。
- Eval: 上述四条 regression fixture + 生产 real probe + 8 周贡献结果台账。

## Dependencies

- **Evolved from**: F116（开源运营流程）
- **Related**: F127（动态 Agent 实例与 catalog overlay）
- **Related**: F143（AgentService provider 扩展点）
- **Related**: F168（社区对象状态与 inbound 编排）
- **Related**: F235（公开 Issue 发布的二次确认边界）

## Risk

| 风险 | 缓解 |
|------|------|
| Grok CLI 协议/版本漂移 | parser 容错未知事件；真实探针；固定最低兼容版本与失败可见性 |
| prompt 或凭据从 argv/repo 泄漏 | prompt-file 0600 + finally cleanup；凭据只在 service user 私有 home |
| Atlas 与现有 Agent 抢任务/自审 | 独立 agentId/session，非 lead，self-claim disabled，QA 审查智能体独立 review |
| 继续退化成 Issue/小 bug 农场 | impact ladder、项目组合、WIP、maintainer signal 和结果指标 pressure test |
| 自动化产生公开副作用 | restrictions + skill 审批门；默认只生成 draft，公开动作必须 operator 批准 |
| 自动续跑失控、旧计划覆盖新指令 | typed checkpoint + 8轮/2小时/2错误上限 + 新用户消息取消 + startup reconcile |
| 飞书不可用拖垮 Atlas / 重复任务行 | 同事务 outbox + fail-open worker + lease + 主表 Run ID/Issue 表 `atlas-run:` 唯一键精确查重 + 有界退避 |

## Key Decisions

| # | 决策 | 理由 | 日期 |
|---|------|------|------|
| KD-1 | Agent 名为 Atlas，agentId=`oss-maintainer` | 身份语义稳定，避免和模型/CLI 名绑定；也避免和现有 `*-forge` 产物 Skill 命名碰撞 | 2026-07-18 |
| KD-2 | 模型使用精确 ID `luccc-grok-4.5` | 本机 `grok models` 和真实探针确认；`grok-4.5` 不是本地 catalog ID | 2026-07-18 |
| KD-3 | first-party 薄 Provider，不伪装 Codex/OpenAI provider | 两个 CLI 的 flags、session 和事件协议不同，复用会制造错误语义 | 2026-07-18 |
| KD-4 | prompt 使用临时文件，不放 argv | 避免进程列表和诊断日志泄露完整上下文 | 2026-07-18 |
| KD-5 | F116 保持流程真相源，F240 只新增 runtime/identity/长期策略 | 防止社区流程双写和漂移 | 2026-07-18 |
| KD-6 | 公开写操作永远 review-required | 外部声誉和不可逆副作用不由后台 Agent 自动决定 | 2026-07-18 |
| KD-7 | 不解析自然语言“下一步”，只接受 typed checkpoint | 文本意图不可幂等、不可审计且容易误循环；结构化状态可限流、恢复和熔断 | 2026-07-18 |
| KD-8 | 复用 scheduler/session chain，不在 provider 内递归调用 Grok | provider 保持单 turn 语义；调度、忙碌避让、持久化和可见性沿用既有可靠边界 | 2026-07-18 |
| KD-9 | 飞书仅作为单向最终一致读模型，写入走 F162 `LarkActionService` | 避免外部 SaaS 反向控制执行状态；保留 ADR-029 审计链并让 Atlas 在飞书故障时继续可靠运行 | 2026-07-22 |
| KD-10 | 开源 Issue 表作为第二投影，不替换通用 Atlas 任务表 | 保留现有线上台账与回滚语义，同时让 Issue 专用字段和人工 `repo#issue` 记录不被通用任务投影覆盖 | 2026-07-23 |

## Timeline

| 日期 | 事件 |
|------|------|
| 2026-07-18 | operator 批准实现并要求线上部署；F240 立项 |
| 2026-07-18 | provider、Atlas identity、Skill、UI preset 与 release contract 完成；Grok 4.5 独立审查发现并关闭四个 CLI/terminal 边缘缺陷，终审 LGTM |
| 2026-07-18 | 修复简化角色迁移误删自定义 agent/roster 的数据丢失问题；Linux 全量检查与可信发布门禁通过 |
| 2026-07-18 | `73178c40a` 部署到 `jd.luccc.uk`；真实 Atlas 两轮调用通过，同一 Grok CLI session 从 messageCount 1 续接到 2 |
| 2026-07-18 | operator 要求补充自动继续；Phase D 采用 typed checkpoint + bounded scheduler loop，避免自然语言“下一步”造成假续跑或无限循环 |
| 2026-07-22 | operator 要求 Atlas 所有任务接入飞书多维表格；Phase E 完成 V28 outbox、Base schema/record adapter、幂等 worker 和运行配置，待生产启用验收 |
| 2026-07-23 | operator 指定开源 Issue 跟踪表并要求完成线上接入；Phase E 增加 V29 双目标投影、独立确认状态与 `atlas-run:` 幂等键，并完成生产双表验收 |

## Review Gate

- Provider/identity/skill 完成后由独立 Grok CLI 会话做非作者 review；发布前再跑质量门和生产 dogfood。
- 生产发布 contract 必须同时保护 `GrokAgentService`、provider export/API registry、环境变量 registry、custom model transport、`opensource-ops`、Grok provider tests，以及 release 外的 CLI executable/Home systemd binding；缺少任一项时 trusted gate fail closed。

## Links

| 类型 | 路径 | 说明 |
|------|------|------|
| Design Gate | `feature-discussions/2026-07-18-f240-forge-grok-design/README.md` | provider、身份、权限与评估决策 |
| Plan | `docs/plans/2026-07-18-f240-forge-grok-agent.md` | 实施与验证步骤 |
| Phase D Plan | `docs/plans/2026-07-18-f240-atlas-bounded-continuation.md` | 有界自动续跑、审批门和回滚步骤 |
| Phase E Plan | `feature-specs/2026-07-22-atlas-feishu-task-sync.md` | 飞书台账状态机、outbox、幂等与验证步骤 |
| Phase E Dual-target Plan | `feature-specs/2026-07-23-atlas-feishu-issue-table-sync.md` | 保留通用表并并行同步开源 Issue 表的状态机与生产验收 |
