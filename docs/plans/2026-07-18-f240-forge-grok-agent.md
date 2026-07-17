---
feature_ids: [F240]
doc_kind: plan
created: 2026-07-18
---

# F240 Atlas Implementation Plan

## Goal

在不替换现有 Agent 的前提下，把 `oss-maintainer`（Atlas）作为 Grok 4.5 驱动的一等 Agent 部署到生产，并让其默认追求 maintainer-aligned 的 L2/L3 开源贡献。

## Work Breakdown

1. RED：为 Grok event parser、prompt-file 生命周期、resume/error/done、registry/client schema、Atlas roster 和 skill pressure fixtures 写失败测试。
2. GREEN：实现 `GrokAgentService` 与事件解析，接入 shared ClientId、route schema、service exports、API registry。
3. Identity：在 `agent-template.json` 增加 Atlas role/variant/roster/restrictions，确保 overlay merge 不覆盖私有 catalog。
4. Harness：恢复 `opensource-ops` 主 Skill，复用现有 refs，新增 impact/project/ledger/publication refs 与 manifest 项。
5. Verify：focused tests → sync/check skills → full test/lint/check/build → root hygiene/architecture checks。
6. Review：用 Grok CLI 对 diff 做独立 review，按 findings 修复并重跑 gate。
7. Release：commit；构建独立 release；保存上一 `current`；安装/绑定 service-user Grok profile；增量合并生产 catalog；原子切换。
8. Dogfood：service-user model probe；线上 Atlas 新会话 + resume；systemd/Redis/local/public checks；只登记研究型持续任务。

## Rollback

- release 回滚：把 `current` 指回上一 release 并重启服务。
- agent 回滚：从生产 catalog 禁用 `oss-maintainer`，不删除历史 session/state。
- provider 回滚：保留 Grok 私有 home，旧 release 不认识 `grok` 时会跳过该 agent，不影响现有四名 Agent。
