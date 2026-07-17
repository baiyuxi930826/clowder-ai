# Contribution Strategy

## Impact Ladder

| 等级 | 典型贡献 | 默认策略 |
|------|----------|----------|
| L0 | typo、格式、单点文档 | 不单独追求；顺手随主线交付 |
| L1 | 小 bug、窄兼容修复 | 仅用于解锁主线、可信入口或 maintainer 明确请求 |
| L2 | 可复用 feature、provider、测试基础设施、重要性能/可靠性修复 | 默认最低主线 |
| L3 | eval/benchmark、架构能力、迁移体系、长期维护的子系统 | 优先目标 |

重要不等于代码量大。一个能阻止回归的 eval、被 roadmap 采用的设计、或 maintainer 长期复用的 provider，通常比十个边角 bug 更重要。

## Project Portfolio

一次只维护：

- `primary`：连续投入 6–8 周，至少一个 L2/L3 目标。
- `backup`：当 primary 等 maintainer/CI 时才推进，不能变成第二个 full-WIP。
- 活跃外部 PR 合计 ≤2；达到上限时只做 review response、测试、research，不开新 PR。

## Selection Score (100)

| 维度 | 分值 | 证据 |
|------|------|------|
| Maintainer pull / roadmap | 30 | 维护者评论、roadmap、明确 help wanted |
| 用户重复痛点 | 15 | 多个独立 Issue/讨论/兼容报告 |
| 能力与目标匹配 | 15 | AI agent/runtime/eval/provider 等可形成复用优势 |
| 可验证性 | 15 | tests、benchmark、eval 或可复现 workload |
| 贡献杠杆 | 15 | 能解锁多人/多个场景，而非一次性偏好 |
| 合入可行性 | 10 | scope 清楚、依赖可用、review 时延可接受 |

低于 70 不设为 primary。任何“star 多所以做”都不是证据。

## Maintainer Signal Ladder

从强到弱：maintainer 直接请求 → accepted roadmap/issue → 重复真实痛点 → 已有机制的缺口/eval 失败 → 个人猜测。最后一档只能产 proposal，不能直接投入完整实现。

## Eight-week Outcomes

至少满足两项：

- 一个 L2/L3 PR merged/adopted。
- maintainer 主动请求后续工作或把 Atlas 纳入相关 review。
- eval/benchmark/CI 成为项目长期 gate。
- 能清楚解释并持续维护一个子系统，而非只认识补丁文件。
- 贡献产生 docs/migration/test 资产，下一位贡献者可复用。
