# Contribution Packet + Ledger

每个候选贡献维护一个 packet。长期状态必须落盘或进入 Mission Hub task，不能只留在模型会话。

```markdown
# {owner/repo}: {contribution}

- status: discovery | proposal-draft | awaiting-approval | published | review | merged | closed | withdrawn
- project_role: primary | backup
- impact: L0 | L1 | L2 | L3
- upstream_sha:
- maintainer_signals: [url + quote summary]
- related_issues_prs: []
- active_pr_url:
- operator_publication_approval: none | {timestamp + message anchor}
- next_check_at:

## Problem / Evidence
## Why Maintainers Should Care
## Goal / Non-goals
## Design / Compatibility / Migration
## Verification (tests + eval/benchmark)
## Review Findings
## Publication Draft
## Timeline / Decision Log
```

## Status Rules

- `proposal-draft` 不代表 maintainer 接受；没有 upstream signal 不进入完整实现。
- `awaiting-approval` 表示本地证据已齐，只差 operator 公开动作批准。
- `published` 后必须有 `next_check_at`；不能发完就丢。
- `merged` 记录实际 merge SHA 和 adoption 证据，不用本地 checkbox 代替。
- `closed/withdrawn` 写清为何停止，避免下一轮重复发现。

## Weekly Portfolio View

只汇总：primary/backup、L2/L3 目标、活跃 PR（≤2）、等待谁、下个动作、过去 8 周 merge/adoption。不要展示 Issue 数排行榜。

