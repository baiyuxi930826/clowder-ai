---
feature_ids: [F240]
doc_kind: discussion
created: 2026-07-18
---

# F240 Design Gate — Atlas + Grok CLI Provider

## Operator Decision

operator 已批准开始实现，并要求最终在线上部署落地。目标是单独的开源贡献 Agent，使用 Grok CLI 下的 Grok 4.5，且贡献层级要从批量小 bug 升级到重要、长期、maintainer-aligned 的工作。

## Decision Packet

| 方案 | 优点 | 代价/风险 | 结论 |
|------|------|-----------|------|
| 巨型 `AGENT.md`，复用现有 provider | 快 | 没有真实 runtime 隔离；身份、session、事件协议混乱 | 拒绝 |
| 把 Atlas 作为 Owen/Ethan 的 variant | 少一条 roster | 会共享角色认知与 review 语义，容易自审/抢任务 | 拒绝 |
| 独立 Agent + first-party Grok provider + F116 Skill | runtime/identity/流程分层，能测、能部署、能持续演进 | 需要 provider、配置、skill、生产安装四条线 | 采用 |

## Provider Contract

```text
AgentRouter
  -> AgentRegistry[oss-maintainer]
  -> GrokAgentService
  -> secure prompt file
  -> grok --prompt-file ... --output-format streaming-json
  -> thought* | text* | end
  -> AgentMessage system_info | text | session_init | error | done
```

- 成功必须同时看到 `end.stopReason=EndTurn`；只有 text、退出码 0 但无 end 也算失败。
- `thought` 先 bounded 聚合，再在第一段 text/end 前发一次 thinking，避免 token 级气泡洪水。
- `end.sessionId` 是 provider session truth；resume 使用 `--resume <sessionId>`，不使用“最近 session”。
- prompt/system context 合并后写临时文件；argv 只含文件路径、模型和非敏感 flags。
- Grok CLI 0.2.93 的 `--prompt-file` 自身就是 single-turn headless 入口；`--single/-p` 需要直接接 prompt，不能与 prompt-file 叠加。
- 未识别事件不伪造 tool lifecycle；保留 raw archive/diagnostic 路径供后续版本扩展。

## Agent Boundary

- Atlas 是开源共建 owner，不是默认 orchestrator，也不是 reviewer。
- 现有任务主控仍负责内部实现，QA 审查智能体仍负责验证/审查；Atlas 只在显式路由或专属 schedule 中运行。
- Atlas 可以读、研究、clone、开 worktree、实现、测试、生成 Issue/PR/comment draft。
- 公开 Issue、评论、push、PR 创建是 `REVIEW_REQUIRED`；没有 operator 明确批准时停止在 draft + evidence packet。

## Contribution Strategy

```text
project portfolio (1 primary + 1 backup, 6–8 weeks)
  -> maintainer demand / roadmap / repeated pain
  -> impact ladder L2/L3 target
  -> proposal before large implementation
  -> WIP <= 2 active PRs
  -> tests/evals/docs/migration evidence
  -> operator approval for public write
  -> maintainer feedback loop
  -> ledger: merged/adopted/ownership, not issue count
```

L0/L1 小修只有三种正当用途：解锁主线、建立一次可信协作入口、maintainer 明确请求。它不能成为 Agent 的默认产出 KPI。

## In-context Observability

- `primary_surface`: Hub agent bubble；CLI error/timeout/stop reason 直接出现在 Atlas 当前 invocation。
- `why_not_dashboard_only`: 用户需要在失败发生处知道是 CLI 缺失、auth、timeout 还是协议未完成，不能等切到统计页。
- `deep_dive_surface`: structured `cliDiagnostics` + provider raw archive（如 invocation 已配置）。
- `noise_dedup_policy`: thought token 合并；相同 CLI warning 不转成多条用户消息；每次 invocation 最多一个 terminal provider error。

## Architecture Ownership

Architecture cells: `identity-session` + `bubble-pipeline`

Map delta: none

Why: 新 agent identity 落在现有 roster/session 子单元；Grok 原始事件映射落在现有 provider-to-bubble normalization 边界。

## Eval / Tracking Contract

- Soft: Skill 与 restrictions 让 Atlas 主动选择高影响路径。
- Hard: typed provider、prompt-file secrecy、stream completion、roster isolation tests。
- Eval: quantity-KPI、small-bug、multi-project sprawl、unauthorized-public-write 四个 pressure fixtures；生产 new/resume real probe。

## Design Gate Verdict

✅ operator 已批准方向；架构归属、权限边界、现场可见性和 Soft/Hard/Eval 三层均明确，可以进入 TDD 实施。
