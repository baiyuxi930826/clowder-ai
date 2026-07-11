# Baiyuxi Agent Studio 重设计规格

## 决策

采用“Agent Mission Console”方向：在 Healthcare Web Patient Portal 的柔和青蓝环境、非对称布局和高对比操作基础上，构建面向任务、Agent、会话、证据和运行状态的高密度工作台。

备选方向已排除：

1. 医疗 Dashboard 直译：视觉接近参考，但会让真实 Agent 工作流被指标卡绑架。
2. 纯开发者控制台：最容易实施，但无法达到用户要求的全新视觉品质。
3. Agent Mission Console（采用）：保留现有产品模型，用参考图的设计语言重新组织层级和状态。

## 架构

视觉系统建立在现有 CSS Token 之上。AppShell、ActivityBar、ThreadSidebar、ChatContainer、MemoryHub、MissionControlPage、SignalInboxView 和 SettingsPage 保持职责；重设计通过 Token、共享页面表面、状态组件和局部结构调整进入，不改变 API、Store 或 Socket。

正式登录页由独立 auth-gate 渲染，需要同步一套静态 Token，不能依赖 Next.js 样式。

## 组件边界

- Shell：全局背景、Activity Bar、上下文侧栏、内容表面。
- Page Header：标题、描述、主要操作和页面级状态。
- State Surface：Loading、Empty、Error、Running。
- Work Cards：Task、Agent、Artifact、Evidence。
- Detail Rail：任务详情、Agent 状态、Workspace、Transcript。
- Settings Navigation：按四个语义分组，保留原 section id。

## 数据流

所有数据来源保持不变。组件只消费现有 hooks/store 结果；视觉层不能发明新 API。Error 状态包装现有异常，Loading/Empty 由已有请求状态互斥派生。

## 错误处理

错误表面必须说明失败对象、保留可用内容并提供重试。技术详情可折叠。离线和只读状态保留现有 ConnectionStatusBar 行为。

## 响应式

桌面使用多栏；中等宽度折叠上下文侧栏；移动端使用单栏和已有 MobileStatusSheet。设计实现不得使用固定桌面宽度破坏现有分支。

## 测试

- Token/颜色守卫。
- Shell、空态、导航分组和状态互斥的组件测试。
- Web 单测与构建。
- 登录页静态文案/结构测试（若现有测试入口可用）。
- 1280×720 桌面和移动宽度视觉截图。
- Bright/Dark 冒烟验证。

## 详细产品与视觉规范

- `docs/redesign/PRD.md`
- `docs/redesign/DESIGN.md`
- `docs/redesign/STITCH_PROMPTS.md`
- `docs/redesign/phase-1-audit/`

## 批准依据

用户已指定 Healthcare Web Patient Portal 为参考，并在完成第一阶段审计后明确要求完成整个项目。本规格将该指令视为采用推荐方向并继续实施的批准。

