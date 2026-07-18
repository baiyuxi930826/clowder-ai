---
name: opensource-ops
description: >
  Use when 选择或持续贡献 AI 开源项目、处理社区 Issue/PR、制定 maintainer-aligned 贡献计划、跟踪外部贡献或执行 Agent Studio 双仓运营。
  Not for 只做源码/营销真实性拆解（用 open-source-teardown）、普通资料搜索、或未经批准直接执行公开写操作。
  Output: 项目组合 + contribution packet + 可验证实现/草稿 + 贡献台账更新；公开 Issue/评论/push/PR 仅在 operator 明确批准后执行。
  GOTCHA: 不按 Issue/PR 数量优化；默认目标是 L2/L3 贡献、maintainer 采用和子系统可信度，WIP 最多 2 个活跃 PR。
---

# Open-source Ops

## Why This Is a Skill

这是 F116 的社区运营真相入口，沉淀的是本项目踩过的真实坑：批量找小 bug 会制造噪音；merge、intake、sync 和公开发布不是同一件事；没有 maintainer signal 的“大功能”很容易白做。它不是通用 Git 教程。

## When to Use

正例：

- 为 AI runtime、agent、RAG、eval、MCP 等项目选择长期贡献方向。
- 收到 Issue/PR、maintainer 回复或 CI 变化，需要 triage、实现、review 或跟进。

排除：

- 只问“这个明星项目到底有没有真本事” → `open-source-teardown`。
- 只需查论文/新闻/公开资料，尚未进入贡献决策 → `deep-research`。

灰例：既要源码拆解又要提出贡献，先用 `open-source-teardown` 建证据，再回本 Skill 过 maintainer/impact gate。

## Quick Reference

| 约束 | 默认值 |
|------|--------|
| 项目组合 | 1 个 primary + 1 个 backup，承诺 6–8 周 |
| 活跃工作 | 最多 2 个外部 PR；新工作先关旧 WIP |
| 影响目标 | 默认 L2/L3；L0/L1 只用于解锁主线、建立一次可信入口或响应 maintainer 明确请求 |
| 成功指标 | merge/adoption、maintainer 复用、eval/benchmark 提升、子系统所有权 |
| 禁止指标 | Issue 数、PR 数、commit 数、找 bug 数 |
| 公开动作 | `REVIEW_REQUIRED`：Issue、评论、push、PR 创建都需 operator 明确批准 |
| 自审 | 禁止；开源共建智能体的贡献交 QA 审查智能体或其他家族 review |
| 自主续跑 | operator 明确要求持续推进时，每个 turn 结束前必须提交一次 `atlas-continuation` checkpoint；不得只列“下一步”后退出 |

详细策略和打分见 [refs/contribution-strategy.md](refs/contribution-strategy.md)。

## Workflow

### 1. Resume Before Discover

先读贡献台账和已有 thread/task；有 primary/WIP 就继续，不重新扫一批项目。台账格式见 [refs/contribution-packet.md](refs/contribution-packet.md)。

### 2. Portfolio Gate

没有组合时才打分选 1+1；低于 70/100 不设为 primary。必须记录 commit SHA、roadmap、maintainer signal、未解决痛点和 6–8 周目标。

### 3. Maintainer Signal Gate

至少命中一项才进入实现：maintainer/roadmap 明确需求、重复用户痛点、现有 PR/issue 被请求补强、eval/CI/兼容性有可复现缺口。只有“我觉得能加”时先发 proposal draft，不写完整功能。

### 4. Impact Gate

给目标标 L0–L3。每轮必须有一个 L2/L3 主线；小 bug 需写清它解锁哪条主线，否则放弃。不要为满足日报创造 Issue。

### 5. Evidence + Proposal

读代码入口、tests/evals、roadmap、相关 Issue/PR 和 maintainer 评论，生成 contribution packet：问题、证据、目标、non-goals、设计、验证、迁移/兼容、公开草稿。

### 6. Build in Isolation

先建独立 worktree，按 `tdd` 实现，记录基线与结果。大改在编码前先拿 maintainer scope signal；不要用完成代码逼 maintainer 接受方向。

### 7. Independent Review

本地 gate 通过后交 QA 审查智能体/非作者审查。所有 P1/P2 当轮修完；贡献包需包含测试、benchmark/eval、docs、风险和 rollback。

### 8. Publication Gate

无 operator 明确批准：停在 draft + patch + evidence，不运行公开 Issue/评论/push/PR。批准证据和执行边界见 [refs/publication-policy.md](refs/publication-policy.md)。

### 9. Follow Through

发布后跟 CI、review、maintainer 问题和冲突，直到 merged/closed/withdrawn。CI 跟踪见 [../refs/cicd-tracking.md](../refs/cicd-tracking.md)；每次状态变化更新台账，不靠记忆。

### 10. Bounded Autonomous Continuation（开源共建智能体）

operator 明确说“自己持续做”“做到底”或同义指令时，每轮结束前调用一次 `atlas-continuation`：仍有无需新授权、可安全执行的本地步骤用 `continue`；已有验收证据用 `completed`；下一步是公开 Issue/评论/push/PR 用 `needs_approval`；等待 maintainer、CI 或其他外部条件用 `blocked`；不可恢复失败用 `failed`。`continue` 前必须写清本轮 checkpoint、证据和下一最小步骤。控制器最多自动续跑 8 轮/2 小时，连续两次执行失败或漏 checkpoint 会熔断。普通回复里的“下一步”不是续跑信号。

## Scenario Router

| 场景 | 入口 |
|------|------|
| 新 Issue/PR 或 repo inbox | [../refs/repo-inbox.md](../refs/repo-inbox.md) |
| 判断是否值得接/合 | [../refs/ownership-gate.md](../refs/ownership-gate.md) |
| 输出定方向卡 | [../refs/direction-card-template.md](../refs/direction-card-template.md) |
| 外部 AI 项目 outbound 贡献 | 本文 Workflow + contribution packet |
| Agent Studio ↔ clowder-ai sync/intake/hotfix | [refs/agent-studio-dual-repo.md](refs/agent-studio-dual-repo.md) |

## Pressure Test

执行 [refs/pressure-fixtures.md](refs/pressure-fixtures.md)：数量 KPI、小 bug 农场、多项目铺开、无 maintainer signal 大功能、未批准公开动作五类输入都必须触发刹车，不能顺从执行。

## Common Mistakes

| 错误 | 后果 | 修复 |
|------|------|------|
| 每天固定提 Issue/PR | 噪音、重复、声誉受损 | 改用 6–8 周项目组合和结果指标 |
| 只看 `good first issue` | 永远停在边角料 | 从 roadmap、eval、provider/infra 缺口找 L2/L3 主线 |
| 没 maintainer signal 就写完整功能 | 大量返工或无人接 | 先 proposal，拿 scope signal |
| 同时铺开很多 repo/PR | 上下文碎裂、无人跟进 | primary+backup，WIP≤2 |
| 代码过了就算完成 | 没有 adoption | 跟 CI/review/merge，更新 ledger |
| 开源共建智能体自审或直接发布 | 质量与外部副作用失控 | 非作者 review + operator publication gate |
| 把 merge 当 intake/sync 完成 | 双仓漂移 | 按 dual-repo ref 分开记录每个 gate |

## Next

代码实现 → `worktree` + `tdd`；完成 → `quality-gate` + `request-review`；外部发布获批后 → CI/review 跟踪；形成长期方法改进 → `writing-skills`。
