# Agent Studio Dual-repo Operations

这条 ref 只服务 `agent-studio`（家）↔ `clowder-ai`（开源仓），不要套到任意第三方项目。

## Invariants

- Agent Studio 是内部真相源；clowder-ai 是公开发布面。
- Issue accept → merge decision → merge → intake decision → ledger，任何一步都不能用下一步代替。
- Merge ≠ intake；sync 完成 ≠ 社区 reconciliation 完成。
- Feature 必须做关联检测并绑定 F 号；bug 必须有复现和回归测试。
- 内部运营 playbook 不同步到公开仓。

## Routes

| 场景 | 路径 |
|------|------|
| Issue triage | 分类 → 关联检测 → label/互链 → duplicate 收敛 → accepted/needs-info/decline |
| Inbound PR | accepted issue gate → quality/direction → intake 预判（absorbed/public-only/manual-port）→ merge → intake ledger |
| Outbound PR | pre-sync allowlist → diff preview → public tests/security scan → review-ready PR draft → operator approval → publish |
| Full sync | sync manifest → dry-run/diff → release validation → PR 内容清单 → post-sync Feature 分包 reconciliation |
| Hotfix | 从最近 sync tag 建 worktree → 精准修复/测试 → hotfix sync → public PR → 回流 main → intake/ledger |
| Labels/archive | 先核 GitHub 实际 label；概念语义不等于 label 已存在；关单附互链和原因 |

Inbox 首反、ownership gate、direction card 和 CI 跟踪分别使用上级 `agent-studio-skills/refs/` 中对应 ref。

