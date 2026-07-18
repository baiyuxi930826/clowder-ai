# F240 Phase D — Atlas Bounded Continuation Plan

## Goal

让 Atlas 在 operator 明确要求自主推进时，不再把“下一步”当作普通回复后退出，而是通过结构化 checkpoint 驱动一个有界、可恢复、审批安全的续跑循环。

## Runtime Contract

1. Atlas 每个自主执行 turn 结束前提交且只提交一次 checkpoint：`continue`、`completed`、`needs_approval`、`blocked` 或 `failed`。
2. 只有 `continue` 创建一次性 scheduler wake；wake 继续使用同一 thread、agentId 和 Grok session chain。
3. 运行状态持久化到 SQLite；API 重启后由现有 dynamic-task hydration 恢复尚未触发的 wake。
4. 默认上限：8 个自动 turn、2 小时、2 次执行/缺 checkpoint 错误。达到任一上限后 fail closed。
5. 用户新消息取消 pending wake 并把 run 标记为 `cancelled_by_user`；旧 invocation 不得重新启动被取消的 run。
6. controller 只调度 Atlas，不执行外部写操作。公开 Issue、评论、push、PR 仍必须停在 `needs_approval`，沿用 operator approval gate。

## Implementation Order

1. RED：schema/store、callback、scheduler metadata、prompt capability 和 cancellation 测试。
2. SQLite V27 + `AtlasContinuationStore`。
3. `AtlasContinuationController` + authenticated callback route。
4. reminder trusted metadata passthrough + Connector invocation settlement hook。
5. user-message cancellation + startup reconciliation。
6. Atlas identity / `opensource-ops` / callback reference contract。
7. focused tests、API build、skill/release checks、独立 review。
8. copy-on-write production release、same-session multi-round smoke、rollback proof。

## Rollback

- 代码回滚：回到上一 immutable release。
- 数据回滚：V27 表保留但旧代码不读取；不删除历史 continuation rows。
- 运行中回滚：取消 `atlas-continuation-*` dynamic tasks；不触碰既有 thread/session/history。
