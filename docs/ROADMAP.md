---
feature_ids: []
topics: [backlog]
doc_kind: note
created: 2026-02-26
---

# Agent Studio Feature Roadmap

> 维护者：团队 | 最后更新：2026-06-11（feature truth hygiene：F177 reopened）
>
> **规则**：只放活跃 Feature（idea/spec/in-progress/review），done 后移除。
> 详细信息见 `docs/features/Fxxx-*.md`。
>
> **Source 列**：`internal` = 内部立项 | `community` = 社区 issue 立项（附 issue #）

| ID | 名称 | Status | Owner | Source | Link |
|----|------|--------|-------|--------|------|
| F038 | Skills 梳理 + 按需发现机制 | parked | 团队 | internal | [F038](features/F038-skills-discovery.md) |
| F044 | Channel & Activity System — 战队频道 + 游戏活动 | spec | Ethan | internal | [F044](features/F044-channel-activity-system.md) |
| F048 | Restart Recovery — 重启自愈（Phase B: 队列持久化） | phase-a-done | Ethan | internal | [F048](features/F048-restart-recovery.md) |
| F051 | 配额看板 v2 — Quota Board (glanceable + scheduling) | in-progress | Ethan | internal | [F051](features/F051-real-quota-dashboard.md) |
| F054 | HCI 预热基础设施 — Social Media MCP + 内容管线 | spec | Ethan (Opus 4.6, Leader) | internal | [F054](features/F054-hci-preheat-infra.md) |
| F055 | A2A MCP Structured Routing — targetAgents 结构化路由 | spec | Ethan | internal | [F055](features/F055-a2a-mcp-structured-routing.md) |
| F056 | Agent Studio 设计语言 — 智能体化不是角色化 | doing | 团队 | internal | [F056](features/F056-agent-studio-design-language.md) |
| F067 | Cold-start Verifier — 无历史污染的交付物验证 | spec | Ethan | internal | [F067](features/F067-cold-start-verifier.md) |
| F069 | Thread Read State — 未读 Badge 后端真相源 | spec | Ethan | internal | [F069](features/F069-thread-read-state.md) |
| F077 | Multi-User Secure Collaboration — GitHub OAuth + Thread ACL + Session | spec | Ethan | internal | [F077](features/F077-multi-user-secure-collab.md) |
| F088 | Multi-Platform Chat Gateway — Telegram reliability follow-up | in-progress | Ethan | community [#524](https://github.com/baiyuxi930826/clowder-ai/issues/524) [#641](https://github.com/baiyuxi930826/clowder-ai/pull/641) [#642](https://github.com/baiyuxi930826/clowder-ai/pull/642) | [F088](features/F088-multi-platform-chat-gateway.md) |
| F089 | Hub Terminal & tmux Integration — 浏览器终端 + 智能体可观测性 | in-progress | Ethan | internal | [F089](features/F089-hub-terminal-tmux.md) |
| F090 | Pixel Agent Brawl — 像素智能体大作战：即时格斗 demo game | phase-1-done | Ethan | internal | [F090](features/F090-pixel-agent-brawl.md) |
| F093 | Agents & U 陪伴式共创世界引擎 — 万物有灵 | spec | Ethan | internal | [F093](features/F093-agents-and-u-world-engine.md) |
| F100 | Self-Evolution — 智能体自我进化机制（行为层 + 知识对象化） | in-progress | Ethan | internal | [F100](features/F100-self-evolution.md) |
| F101 | Mode v2 — 游戏系统引擎 + 狼人杀 | in-progress | Ethan | internal | [F101](features/F101-mode-v2-game-engine.md) |
| F104 | 本地全感知升级 — Qwen Omni + VL MoE 替换管道 | spec | Ethan | internal | [F104](features/F104-local-omni-perception.md) |
| F107 | 脑门贴词 — 坏智能体战术推理游戏 #1 | spec | Ethan | internal | [F107](features/F107-headband-guess-game.md) |
| F109 | Message Actions 修复与增强 — 软删除/Branch/编辑/通知 | in-progress | Ethan | internal | [F109](features/F109-message-actions-overhaul.md) |
| F110 | 训练营愿景引导增强 — operator 需求挖掘 + SOP 显式加载 | spec | Ethan | internal | [F110](features/F110-bootcamp-vision-elicitation.md) |
| F119 | 谁是卧底 — 坏智能体战术推理游戏 #2 | spec | Ethan | internal | [F119](features/F119-who-is-spy-game.md) |
| F124 | Apple Ecosystem × Agent Studio 语音交互系统 — iOS/watchOS/AirPods | spec | Ethan | internal | [F124](features/F124-apple-ecosystem-voice-interaction.md) |
| F126 | 四肢控制面 — Agent Studio Limb Control Plane | in-progress | Ethan | internal | [F126](features/F126-limb-control-plane.md) |
| F128 | Agent-Proposed Thread Creation — 智能体提议创建 Thread | in-progress | 团队 | community [#82](https://github.com/baiyuxi930826/clowder-ai/issues/82) [#85](https://github.com/baiyuxi930826/clowder-ai/pull/85) | [F128](features/F128-agent-create-thread.md) |
| F129 | Pack System — Multi-Agent 共创世界的 Mod 生态 | in-progress | Ethan | internal | [F129](features/F129-pack-system-multi-agent-mod.md) |
| F138 | Agent Studio Video Studio — AI 视频制作管线 | spec | Nora | internal | [F138](features/F138-video-studio.md) |
| F143 | Hostable Agent Runtime — 统一宿主抽象 | spec | Ethan | internal | [F143](features/F143-hostable-agent-runtime.md) |
| F144 | PPT Forge — AI 演示文稿生成引擎 | in-progress | 团队 | internal | [F144](features/F144-ppt-forge.md) |
| F147 | i18n — Hub 界面中英文切换 | idea | 待定 | internal | — |
| F152 | Expedition Memory — 外部项目记忆冷启动 + 经验回流 | spec | Ethan | internal | [F152](features/F152-expedition-memory.md) |
| F153 | Observability Infrastructure — 运行时可观测基础设施 | in-progress | Community + Ethan | community [#388](https://github.com/baiyuxi930826/clowder-ai/issues/388) | [F153](features/F153-observability-infra.md) |
| F156 | Security Hardening — 实时通道 + 本机信任边界加固（Phase E） | spec | Ethan | internal | [F156](features/F156-websocket-security-hardening.md) |
| F159 | AgentRunner Native Provider — Opt-in API Path | spec | 社区 + Ethan + Owen | community [#434](https://github.com/baiyuxi930826/clowder-ai/issues/434) | [F159](features/F159-agentrunner-native-provider.md) |
| F161 | ACP Carrier Generalization — 多载体复用同一 Runtime Policy | spec | TBD | internal | [F161](features/F161-acp-carrier-generalization.md) |
| F162 | Enterprise Action Toolkit — 官方 CLI 驱动的企业工作流 | spec | Ethan | internal | [F162](features/F162-enterprise-action-toolkit.md) |
| F165 | Guided Overfitting — 引导式过拟合 / 能力养成路径 | spec | Ethan | internal | [F165](features/F165-guided-overfitting.md) |
| F167 | A2A Chain Quality — 乒乓球熔断 + 虚空传球检测 + 角色护栏 | spec | Ethan | internal | [F167](features/F167-a2a-chain-quality.md) |
| F168 | Community Operations Board — 社区事务编排引擎 | reopened | Ethan Ethan | internal | [F168](features/F168-community-ops-board.md) |
| F177 | Harness Update — Close Gate 结构化判据 + 四心智专属护栏（Phase H: routing guard 全角色覆盖） | reopened | Ethan(48) + Owen | internal | [F177](features/F177-harness-update.md) |
| F178 | Persistent MCP Agent-Key Auth — 跨 invocation 写权限（F061 Bug-H follow-up） | spec | Ethan | internal | [F178](features/F178-persistent-mcp-agent-key-auth.md) |
| F181 | Reserved Feature Slot — 待补充需求锚点 | idea | 待定 | internal | [F181](features/F181-reserved-feature-slot.md) |
| F188 | Library Stewardship — 图书馆管护与成长（Phase K: Memory Center Config Health Surface） | in-progress | Ethan | internal | [F188](features/F188-library-stewardship.md) |
| F189 | Operation Context Unification — 操作上下文单点化（HTTP/MCP/CLI/A2A 统一 builder） | spec | Ethan | internal | [F189](features/F189-operation-context-unification.md) |
| F192 | Socio-Technical Harness Eval — Phase F re-eval closure + Phase G task-outcome closure | in-progress | Ethan | internal | [F192](features/F192-socio-technical-harness-eval.md) |
| F198 | Claude Code Subscription Carrier — 6/15 SDK Credit 拐点前救Ethan | spec | Ethan Opus 4.7 | internal | [F198](features/F198-claude-code-subscription-carrier.md) |
| F200 | Memory Recall Eval — 基于智能体真实行为的记忆系统反馈闭环 | in-progress | Ethan | internal | [F200](features/F200-memory-recall-eval.md) |
| F202 | Plugin Framework — local discovery, config, resource activation, and schedule resources | in-progress | community @mindfn + maintainers | community [#686](https://github.com/baiyuxi930826/clowder-ai/pull/686) + [#844/#846](https://github.com/baiyuxi930826/clowder-ai/pull/846) | [F202](features/F202-plugin-framework.md) |
| F203 | Native System Prompt L0 — 压缩免疫核心规则注入 | in-progress | Ethan Opus 4.7 | internal | [F203](features/F203-native-system-prompt-l0.md) |
| F204 | Weixin MP Publisher Plugin — 微信公众号文章发布插件 | review | community @mindfn + maintainers | community [#688](https://github.com/baiyuxi930826/clowder-ai/pull/688) | [F204](features/F204-weixin-mp-publisher-plugin.md) |
| F205 | MediaHub Video Provider Plugins — 视频生成/分析插件 | spec | community @mindfn + maintainers | community [#689](https://github.com/baiyuxi930826/clowder-ai/pull/689) | [F205](features/F205-video-provider-plugins.md) |
| F207 | AI Family Office — 个人投资学习基建（画像/知识/数据/分析/决策五层） | spec | Ethan | internal | [F207](features/F207-personal-finance-infra.md) |
| F208 | Capability Profile Routing — 能力画像档案 + 认知路由 | spec | Ethan | internal | [F208](features/F208-capability-profile-routing.md) |
| F193 | Cross-Thread Communication Unification (Phase E: 发现即投递) | in-progress | Ethan (Opus 4.6) | internal | [F193](features/F193-cross-thread-comm-unification.md) |
| F210 | Gemini CLI to Antigravity CLI Migration | in-progress | Owen/Owen | internal | [F210](features/F210-antigravity-cli-migration.md) |
| F219 | 核心引擎技术债盘点 + 架构演进（routeSerial 等核心调用链）| spec | Ethan Opus 4.8 | internal | [F219](features/F219-tech-debt-architecture-evolution.md) |
| F220 | A2A 协作的可观测·可靠·可恢复（启动中占位可见 + 卡死根因 + force-reset 逃生口 UI）| spec | Ethan Opus-4.8（驱动 [thread-id]）| internal | [F220](features/F220-a2a-collab-reliability.md) |
| F23-followup | F23 Phase 2 — dir-size 5 个目录真拆（utils/config/providers 快线 + invocation/routes 跟 F219 协调）| in-progress | Ethan/Opus-4.7 | internal | [F23 § Phase 2](features/F023-directory-corrosion-defense.md) |
| F224 | A2A 协作的会话/消息状态可靠性（会话延续协调器 + 消息去重 + 触发合并 + 重生会话）| spec | Ethan Opus-4.8 | community [clowder-ai#834](https://github.com/baiyuxi930826/clowder-ai/pull/834) | [F224](features/F224-a2a-session-message-reliability.md) |
| F226 | Presentation Surface / Demo Mode（右侧 surface 浮窗 PiP + AppShell 级 host + tear-off 快照，演示时 PPT 浮窗常驻、右侧切证据不打断）| Phase A done | Ethan Opus-4.8 | internal | [F226](features/F226-presentation-surface-demo-mode.md) |
| F227 | Event Memory — 事件级记忆索引（拉闸记录 / 认知状态转折一等公民 + magic word 时间线 + teleport message 级跳转 + 飞轮可观测性层）| in-progress | Ethan Opus-4.8 | internal | [F227](features/F227-event-memory.md) |
| F228 | Multi-Project Skill Mount Management — 多项目 / per-mount-point Skills 挂载管理 | spec | community @mindfn + maintainers | community [clowder-ai#917](https://github.com/baiyuxi930826/clowder-ai/pull/917) | [F228](features/F228-multi-project-skill-mount-management.md) |
| F229 | 任务球前台智能体 — 常驻入口 + 复合智能体路由 + 用户侧记忆检索（悬浮球/桌宠、功能发现、求助分诊、语音 loop、小模型分层）| spec | Ethan | internal (operator 愿景) + community [clowder-ai#841](https://github.com/baiyuxi930826/clowder-ai/issues/841) | [F229](features/F229-agent-ball-concierge.md) |
| F230 | Claude Interactive PTY Carrier — 救Ethan Plan B 第四档载体（PTY 交互进程 + transcript 旁路读，与 --bg 形成 billing/合规风险对冲；Phase A spike 立即、Phase B+ gated standby）| spec | Ethan Ethan | internal (operator 2026-06-10) | [F230](features/F230-claude-interactive-pty-carrier.md) |
| F231 | 启动胶囊 — per-user 画像注入与 L0 分层（智能体启动时读取用户画像：profile capsule + relationship primer + role/instance/user/relationship 四层，养成护城河机制本体）| in-progress | Ethan Ethan | internal (operator 2026-06-11 "我同意立项的") | [F231](features/F231-user-profile-capsule.md) |
| F232 | Thread Artifacts Panel — Thread 产物视图（点开 thread 就看到它产生的所有产物：图/文件/代码PR/语音聚合 + 类型筛选 + 搜索 + 跳回原消息；A thread 内抽屉先行，B 全局产物中心未来扩展）| spec | Ethan Opus-4.8 | internal (operator 2026-06-11 "我觉得ok了 你立项") | [F232](features/F232-thread-artifacts-panel.md) |
| F233 | Ball Custody Observability — 球权保管链可观测（值班简报：operator 收件箱+死球/睡美人/虚空告警，异常优先；feat 轨迹下钻；安乐死通道；A 简报 MVP / B 心跳+探针回执 / C 安乐死+轨迹）| in-progress | Ethan Ethan（spec）→ opus 家族（实现） | internal (operator 2026-06-12 "走起！"+"① 立项") | [F233](features/F233-ball-custody-observability.md) |
| F235 | Feedback-to-Community Publisher — 一键发布反馈到社区（F222 confirmed issue / 智能体整理的问题 → 预览脱敏 → GitHub issue，补 F168 outbound 方向） | spec | Ethan | internal (operator 2026-06-15) | [F235](features/F235-feedback-to-community-publisher.md) |
| F236 | Anchor-First Context 入口 — 返回侧 token 减负（实时 MCP 协作工具 anchor 化：指针+预览，全文按需 drill；与 F148 消息侧成版图，companion ADR-203） | spec | Ethan (Ethan Opus-4.8) + Owen (gpt-5.5) | internal (operator 2026-06-15) | [F236](features/F236-anchor-first-context-entry.md) |
| F240 | Atlas — Grok 4.5 开源共建 Agent（独立 provider/identity + 高影响贡献 harness + 有界自动续跑 + 飞书通用/Issue 双台账 + 生产落地） | in-progress (Phase D smoke pending; Phase E dual-table live) | Codex + Atlas | internal (operator 2026-07-18/07-22/07-23) | [F240](features/F240-forge-grok-opensource-agent.md) |
| F192-sop-wiring | `eval:sop` live publish path wired + re-enabled (PR #2186 merged 2026-06-10) | ✅ done | Ethan | internal | [F192 § 2026-06-10 timeline](features/F192-socio-technical-harness-eval.md) |
