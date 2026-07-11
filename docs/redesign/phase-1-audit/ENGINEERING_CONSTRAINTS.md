# 工程约束与实现边界

本文件用于防止 Stitch 视觉方案破坏现有功能和技术契约。

## 当前技术基础

- Next.js 14 App Router
- React 18
- Tailwind CSS 3
- Zustand 状态管理
- Socket.IO 实时状态
- OKLCH 主题 Token
- Light / Dark Theme
- PWA、语音、CodeMirror、xterm、Mermaid、React Flow 等富交互能力

## 必须复用的设计系统

- `packages/web/src/app/theme-tokens.css`
- `packages/web/src/app/console-tokens.css`
- `packages/web/src/app/console-shell.css`
- `packages/web/src/app/console-controls.css`
- `packages/web/src/app/agent-persona-tokens.css`
- `packages/web/src/app/connector-tokens.css`

Stitch 选定的颜色、圆角、阴影和间距必须先映射为 Token，再进入组件。禁止把导出稿中的 Hex、阴影和尺寸批量硬编码进 JSX。

## 需要保持稳定的结构

### 应用壳层

- `AppShell.tsx` 管理 Activity Bar、Thread Sidebar、页面内容、演示浮窗和前台 Agent。
- 设置、知识、信号和任务页面会隐藏 Thread Sidebar；设计稿必须保留这种上下文差异。
- 会话路由切换时 `ChatContainer` 保持挂载，用来保护 Socket、滚动和会话状态。

### 主会话工作台

- `ChatContainer.tsx` 当前约 1287 行，承载大量跨状态编排。
- `ChatInput.tsx` 当前约 885 行，包含附件、语音、模式、草稿、回复、发送和停止。
- 重设计应优先调整 Token、布局外壳和叶子组件，不应先对这两个文件做整体重写。

### 路由和上下文

- `/` 与 `/thread/[threadId]` 共享同一个聊天布局。
- Memory、Signals、Mission 等页面会通过 `?from=` 保留返回会话的上下文。
- 设计不能删除或隐藏这种“从工作流返回原会话”的能力。

### 响应式行为

- 桌面端右侧状态面板在移动端由 `MobileStatusSheet` 替代。
- Thread Sidebar 在桌面和移动端使用不同的打开方式。
- 首轮 Stitch 可先确定桌面布局，但组件结构必须能降级为移动 Sheet，而不是简单横向压缩。

### 正式登录入口

- 登录页属于 `deploy/auth-gate/server.mjs`，不在 Next.js 页面树中。
- 设计实现必须单独同步登录页 Token，不能假设修改 Web 包就会改变登录页。

## 不允许的实现方式

1. 用 Stitch 导出的前端代码整体覆盖 `packages/web`。
2. 改变 API、Socket event、Zustand store 或 thread route 来迁就视觉稿。
3. 删除已有 loading、error、offline、authorization、running 或 mobile 状态。
4. 将所有页面统一成相同的三列卡片 Dashboard。
5. 混用新的组件系统与现有 Tailwind/Token 体系。
6. 用颜色作为 Agent、任务或错误状态的唯一识别方式。

## 设计交付必须包含

- 1440 px 桌面主屏。
- 至少一个窄屏重排说明。
- 页面、卡片、控件和徽标的圆角层级。
- Typography scale。
- Light 模式 Token；方向确认后补 Dark 模式。
- Hover、focus、selected、disabled、loading 和 error 状态。
- 真实长度中文文案，不使用 `Lorem ipsum`。
- 组件名称和用途说明，便于映射到现有代码。

## 当前审计环境限制

本地 Web 可在端口 3003 运行；API 因当前 Windows Node 与 `better-sqlite3` 原生 binding 不匹配未启动。该问题只限制动态数据取证，不改变本次重设计的工程边界。本阶段不修复该运行时问题。

