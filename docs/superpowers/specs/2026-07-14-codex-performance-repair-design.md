# Clowder AI Codex 执行性能修复设计

## 背景与目标

线上慢任务的主链路不是单一网络故障：高推理档位、串行的多 Agent/tool loop 与每轮重新启动 CLI/MCP 共同决定总时长；`t3.small` 的 2 vCPU / 2 GiB、swap 与磁盘压力进一步放大冷启动。当前代码还会为每次 API-key Codex 调用创建新的临时 HOME，导致 rollout 无法在下一轮 resume 中找到，并持续累积磁盘占用。

本轮只做可独立验证、风险最低的 P1/P2 修复：

1. 让同一用户、运行账号、Agent 与 provider 复用稳定且隔离的 Codex HOME。
2. 阻止账号环境变量覆盖受管 HOME，避免跨账号读取会话或凭据。
3. 让 context snapshot 与图片扫描读取本轮真正使用的 `CODEX_HOME`。
4. Direct Responses 路径不创建 CLI HOME 或临时 model catalog。
5. 增加 CLI 启动到首事件的低基数耗时诊断，不改变路由和执行语义。
6. 完成本地测试、release 构建；OCI 镜像仅在具备真实入口、CLI/MCP 依赖和持久卷契约时交付。

不在本轮实现 MCP 合并/常驻池、分布式 worker、A2A DAG 重构、历史临时目录自动清理或生产部署。这些改动需要独立容量与兼容性设计。

## 稳定 HOME 设计

仅当 `authMode=api_key`、存在 custom base URL 且实际走 Codex CLI 时启用受管 HOME。OAuth 保持真实用户 HOME，以便 Codex 刷新已有订阅凭据；Direct Responses 不需要 CLI HOME。

稳定 scope 由以下非密钥字段组成：

- `auditContext.userId`
- `runtimeAccountId`，无绑定时使用固定值 `unbound`
- `agentId`
- 规范化后的 provider base URL（去掉 query、fragment 与末尾 `/`）

scope 采用 SHA-256 摘要，不把 API key、用户名、账号 ID、URL、invocation ID 或 session ID 原文写入路径与日志。目录结构为：

```text
<AGENT_STUDIO_DATA_DIR | AGENT_STUDIO_HOME | ~/.agent-studio>/
  codex-api-key-homes/v1/<scope-hash>/home/.codex/
```

目录创建为 owner-only；拒绝符号链接和非目录节点，解析后的真实路径必须仍位于受管 root 内。并发初始化同一 scope 必须幂等。稳定 HOME 不在 invocation `finally` 删除；目录数量由身份 scope 限定，而不是随调用次数线性增长。

## 环境与会话边界

环境变量处理顺序：

1. 合并 callback env 与 account env，并继续过滤 `LOCAL_API_KEY` 及已转为 CLI config 的 base URL 变量。
2. 决定 Direct Responses 或 CLI transport。
3. Direct Responses 成功时直接返回，不解析受管 HOME，也不创建 model catalog。
4. CLI API-key custom provider 解析稳定 HOME。
5. 在 account env 合并完成后强制写回 `HOME`、`USERPROFILE`、`CODEX_HOME`，受管值拥有最终优先级。
6. CLI、context snapshot resolver 与 image scanner 使用同一 `CODEX_HOME`。

`runtimeAccountId` 由账号解析层传入 `AgentServiceOptions`，不能从 API key 派生。缺少 `auditContext.userId` 时 API-key CLI 路径 fail closed，避免多个匿名调用落入同一隔离域。

旧的 `/tmp/codex-apikey-*` 不自动迁移或删除：这些目录缺少可信身份映射，混拷会造成跨用户会话污染。新版本上线后，旧 session 最多经历一次现有 self-heal，新 session 会进入稳定 HOME；旧目录清理另按年龄与进程引用执行。

## 临时 model catalog 生命周期

model catalog 只在确定走 CLI 后创建，并放入覆盖完整 CLI 路径的 `try/finally`。这样 Direct Responses、L0 compile 失败和 CLI 前置失败都不会遗留临时目录。

## 启动耗时观测

本轮只补一条低风险诊断：从开始调用 CLI transport 到收到首个 CLI event 的毫秒数，以及是否收到事件。日志/trace 只能包含低基数属性，不写 HOME 路径、session ID、thread ID、用户 ID 或 API key。现有路由、超时、MCP server 数量与 tool contract 均保持不变。

## 本地镜像边界

仓库当前生产方式是 systemd + pnpm source release，尚无 Dockerfile。不能把 `pnpm build` 冒充镜像构建。若本轮新增 OCI 镜像，必须至少满足：

- 使用固定关键输入的多阶段构建并能启动现有 API/Web 入口。
- 包含运行时需要的 Node、pnpm、Git 与原生模块依赖。
- 明确 Redis、工作区、上传、SQLite/数据目录及受管 Codex HOME 的 volume/env 契约。
- Codex/MCP 子进程在容器内可被发现；无法验证的外部 CLI 明确标为功能限制。
- 提供容器级 healthcheck，并在本机完成 build 与 smoke test。

本地 OCI 构建的可重复性边界必须如实描述：Dockerfile frontend 固定多架构 index digest，`linux/amd64` Node 与 Redis 基础镜像固定 manifest digest，pnpm、Codex CLI 与 Claude Code CLI 固定顶层版本；最终构建由调用方用当前 Git SHA 传入 `OCI_REVISION`。Debian APT 索引与全局 CLI 的 npm 间接依赖仍可能随上游漂移，本轮不引入脆弱的 Debian snapshot 源，因此不宣称镜像可按位复现。

若上述入口和依赖无法在不改变生产拓扑的前提下闭合，本轮交付真实 release build，并把容器化作为单独阶段报告，不能交付不可运行的占位镜像。

## 测试与验收

必须先看到旧实现下的红灯，再写生产代码：

- 同 scope 的 fresh/resume 使用相同 HOME；不同用户、账号、Agent 或 provider 使用不同 HOME。
- 仅 URL 尾斜线差异时 scope 相同；路径和 marker 不包含敏感原文。
- account env 无法覆盖三个 HOME 变量。
- OAuth 与成功的 Direct Responses 不调用 HOME resolver。
- context snapshot resolver 接收本轮 `CODEX_HOME`。
- home manager 的确定性、权限、符号链接拒绝和并发初始化测试通过。
- 账号解析层把 `resolvedAccount.id` 作为 `runtimeAccountId` 传入。
- 相关 API 单测、lint、全仓构建通过；本地镜像若存在，必须 build、启动和 healthcheck 通过。

## 生产边界

本轮不自动发布新代码。AWS 在目标区域没有精确 4C4G，最接近的 4 vCPU 方案为 4C8G，但用户已明确拒绝 4C8G，因此本轮保持现有实例、EIP/DNS 与生产运行状态不变。若后续重新选择规格，必须先确认机型与成本；任何扩容都要保留快照/回滚路径，并在变更后验证 vCPU、内存、systemd、Redis、readiness、登录页与公网链路。
