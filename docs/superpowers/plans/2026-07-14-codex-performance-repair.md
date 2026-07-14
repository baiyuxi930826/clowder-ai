# Clowder AI Codex 执行性能修复实现计划

> 执行要求：使用 TDD；每项先运行红灯测试，再做最小实现，最后执行定向和全量验证。实现者与审查者分离。

**目标：** 修复 API-key Codex 每轮临时 HOME 导致的 session resume 失败和磁盘线性增长，收紧环境隔离，补齐 context 读取与启动耗时诊断，并完成本地 release/镜像验证。

**架构：** 增加独立的 stable-home manager，以用户/运行账号/Agent/provider 的非敏感摘要分区；Codex CLI、context resolver 和 image scanner 共享该 invocation 的 `CODEX_HOME`。Direct Responses 与 OAuth 不进入该路径。

---

## 任务 1：稳定 HOME manager（TDD）

**文件：**

- 新增 `packages/api/src/domains/agents/services/agents/providers/codex-api-key-home.ts`
- 新增 `packages/api/test/codex-api-key-home.test.js`

- [ ] 写确定性、scope 隔离、URL 规范化、0700、并发初始化、符号链接拒绝与路径脱敏测试。
- [ ] 构建 API 并运行测试，确认因模块/行为缺失而失败。
- [ ] 实现最小 resolver；不使用 API key 派生 scope，不在 invocation 完成时删除稳定目录。
- [ ] 重建并确认测试通过。

## 任务 2：接入 Codex CLI 与会话上下文（TDD）

**文件：**

- 修改 `packages/api/src/domains/agents/services/types.ts`
- 修改 `packages/api/src/domains/agents/services/agents/invocation/invoke-single-agent.ts`
- 修改 `packages/api/src/domains/agents/services/agents/providers/CodexAgentService.ts`
- 修改 `packages/api/src/domains/agents/services/agents/providers/codex-session-context-snapshot.ts`
- 修改 `packages/api/test/codex-agent-service.test.js`
- 修改相应 `invoke-single-agent` 测试

- [ ] 写 fresh/resume 同 HOME、不同 scope 隔离、account env 无法覆盖、OAuth/Direct Responses 不建 HOME、context resolver 收到 `CODEX_HOME` 的红灯测试。
- [ ] 把测试中的旧 `CAT_CODEX_*` 名称改为当前 `AGENT_CODEX_*`，确保真正覆盖 CLI transport。
- [ ] 构建并运行定向测试，记录预期失败。
- [ ] 在 `AgentServiceOptions` 增加 `runtimeAccountId`，从 `resolvedAccount.id` 传入。
- [ ] 在 Codex 服务中延迟决定 transport；只为 API-key CLI 解析受管 HOME，并在 account env 后强制写回 HOME 变量。
- [ ] context resolver 与图片扫描改用同一 `CODEX_HOME`。
- [ ] model catalog 延迟到 CLI 路径并保证所有退出分支清理。
- [ ] 重建并运行定向回归。

## 任务 3：启动耗时诊断（TDD）

**文件：**

- 修改 `packages/api/src/domains/agents/services/agents/providers/CodexAgentService.ts` 或现有 CLI spawn 观测模块
- 修改对应测试

- [ ] 写首事件耗时只记录一次、无事件时正确标记且不包含高基数字段的测试。
- [ ] 运行红灯测试。
- [ ] 实现最小计时与结构化日志/trace 属性，不修改超时和流语义。
- [ ] 运行定向回归。

## 任务 4：本地 release 与 OCI 镜像验证

**文件：** 依据容器运行时审计决定；不得新增不可启动的占位 Dockerfile。

- [ ] 运行 shared、MCP、API、Web 的生产构建。
- [ ] 识别真实 API/Web 启动命令、运行时 CLI、原生依赖、Redis 与持久卷契约。
- [ ] 若契约闭合，新增固定 frontend/Node/Redis digest 与顶层 CLI 版本的多阶段 Dockerfile/ignore/healthcheck，执行本地 `docker build`、启动与健康检查；构建时传入当前 Git SHA 作为 `OCI_REVISION`。
- [ ] 记录可重复性边界：Debian APT 与全局 CLI 的 npm 间接依赖仍会漂移，不引入 Debian snapshot，也不宣称镜像可按位复现。
- [ ] 若契约不能安全闭合，保留 release build 证据，并把完整容器化拆为后续阶段，明确缺口。

## 任务 5：验证与交叉审查

- [ ] 运行 Codex service/home/context 与 invoke-single-agent 定向测试。
- [ ] 运行 API lint 和相关测试套件。
- [ ] 运行 `pnpm build`。
- [ ] 检查 git diff，仅包含本轮文件，不触碰用户已有未跟踪目录。
- [ ] 由独立审查者做规格符合性审查，再做代码质量/安全审查；修复 P1/P2 后复测。

## 任务 6：服务器规格决策（本轮不变更）

- [x] 核实 AWS 目标区域没有精确 4C4G 规格。
- [x] 记录用户拒绝 `c6a.xlarge` 4 vCPU / 8 GiB（4C8G）。
- [x] 保持现有实例、EIP/DNS 与生产服务不变；不创建快照、不停机、不执行扩容。
- [ ] 若用户后续选定非 4C8G 方案，再另立变更窗口和回滚/验收清单。

## 完成定义

只有在红灯证据、定向回归、lint、全仓构建和独立审查均完成后，才能声称本地修复完成。没有执行的生产发布或 AWS 变更必须明确标注，不能用本地结果代替线上验证。
