# Baiyuxi Agent Studio 重设计实现计划

> **面向 AI 代理的工作者：** 必需子技能：使用 superpowers:executing-plans 逐任务实现此计划。步骤使用复选框（`- [ ]`）语法跟踪进度。

**目标：** 将 Healthcare Portal 风格转化为统一的 Agent Mission Console，同时保留现有 Next.js、Store、Socket、路由、主题与移动端契约。

**架构：** 先扩展现有 OKLCH/Console Token 和共享页面表面，再通过局部组件重构统一 Chat、Mission、Memory、Signals、Settings 与 auth-gate。所有数据流继续使用现有 hooks/store；重设计只改变语义结构、状态呈现和视觉层。

**技术栈：** Next.js 14、React 18、TypeScript、Tailwind CSS 3、Zustand、Vitest、Node test、CSS Token。

---

## 文件结构

- 修改 `packages/web/src/app/theme-tokens.css`：环境、表面、文本和语义色角色。
- 修改 `packages/web/src/app/console-tokens.css`：壳层、卡片、字段、按钮、焦点和圆角 Token。
- 修改 `packages/web/src/app/console-shell.css`：全局壳层、背景、页面表面和响应式规则。
- 修改 `packages/web/src/components/ActivityBar.tsx`：导航视觉与稳定的可访问状态。
- 修改 `packages/web/src/components/ChatContainer.tsx`：首次使用空态和主工作区层级。
- 创建 `packages/web/src/components/StudioEmptyState.tsx`：共享空态原语。
- 创建 `packages/web/src/components/StudioStateSurface.tsx`：Loading/Error 状态原语。
- 修改 `packages/web/src/components/memory/MemoryHub.tsx` 与 `RecallFeed.tsx`：稳定页面骨架。
- 修改 `packages/web/src/components/signals/SignalInboxView.tsx`、`SignalStatsCards.tsx`：互斥状态和统计层级。
- 修改 `packages/web/src/components/mission-control/MissionControlPage.tsx`、`CreateIntentCardForm.tsx`：任务/详情双栏与可读表单。
- 修改 `packages/web/src/components/settings/SettingsShell.tsx`、`SettingsNav.tsx`、`settings-nav-config.ts`：分组导航和可访问标签。
- 修改 `deploy/auth-gate/server.mjs`：同步登录页品牌语言。
- 新增或修改 `packages/web/src/components/__tests__/`、`components/memory/__tests__/`、`components/signals/__tests__/`：行为回归测试。

### 任务 1：设计 Token 与共享状态原语

**文件：**
- 修改：`packages/web/src/app/theme-tokens.css`
- 修改：`packages/web/src/app/console-tokens.css`
- 修改：`packages/web/src/app/console-shell.css`
- 创建：`packages/web/src/components/StudioStateSurface.tsx`
- 创建：`packages/web/src/components/StudioEmptyState.tsx`
- 测试：`packages/web/src/components/__tests__/studio-state-surface.test.tsx`

- [ ] **步骤 1：编写状态互斥测试**

测试分别渲染 loading、empty 和 error，断言每次只存在一个 `data-state`：

```tsx
expect(container.querySelectorAll('[data-state]').length).toBe(1);
expect(container.querySelector('[data-state="loading"]')).not.toBeNull();
```

- [ ] **步骤 2：运行测试确认失败**

运行：`pnpm --filter @agent-studio/web exec vitest run src/components/__tests__/studio-state-surface.test.tsx`  
预期：FAIL，模块 `StudioStateSurface` 不存在。

- [ ] **步骤 3：实现最小共享组件**

```tsx
export function StudioStateSurface({ state, title, description, action }: Props) {
  return <section data-state={state} className={`studio-state-surface studio-state-${state}`}>...</section>;
}
```

- [ ] **步骤 4：加入语义 Token 与壳层 CSS**

增加 `--console-app-surface`、`--console-section-surface`、`--console-action-strong`、`--console-radius-app`、`--console-radius-card`，所有颜色映射现有 OKLCH primitive。

- [ ] **步骤 5：运行组件测试与颜色守卫**

运行：`pnpm --filter @agent-studio/web exec vitest run src/components/__tests__/studio-state-surface.test.tsx src/__tests__/color-token-audit.test.ts`  
预期：全部 PASS。

### 任务 2：统一应用壳层与 Activity Bar

**文件：**
- 修改：`packages/web/src/components/AppShell.tsx`
- 修改：`packages/web/src/components/ActivityBar.tsx`
- 修改：`packages/web/src/app/console-shell.css`
- 测试：`packages/web/src/components/__tests__/activity-bar-referrer.test.ts`
- 测试：`packages/web/src/components/__tests__/AppShell-presentation-kd1.test.tsx`

- [ ] **步骤 1：补充导航状态测试**

断言聊天、知识、任务、信号和设置仍保留原路径和 `aria-current`，不因样式重构改变跳转。

- [ ] **步骤 2：运行测试确认基线**

运行：`pnpm --filter @agent-studio/web exec vitest run src/components/__tests__/activity-bar-referrer.test.ts src/components/__tests__/AppShell-presentation-kd1.test.tsx`  
预期：PASS。

- [ ] **步骤 3：应用新壳层类和语义结构**

给 AppShell 增加稳定的 `studio-app-frame` 与 `studio-main-canvas`；Activity Bar 继续使用原按钮与事件，只调整选中、hover、badge 和分隔视觉。

- [ ] **步骤 4：重新运行导航测试**

预期：原测试全部 PASS。

### 任务 3：主工作台与首次使用空态

**文件：**
- 修改：`packages/web/src/components/ChatContainer.tsx`
- 修改：`packages/web/src/components/ChatContainerHeader.tsx`
- 使用：`packages/web/src/components/StudioEmptyState.tsx`
- 测试：`packages/web/src/components/__tests__/chat-container-mobile.test.ts`
- 新增：`packages/web/src/components/__tests__/chat-container-first-use.test.tsx`

- [ ] **步骤 1：编写首次使用测试**

断言无 Agent 时只出现一个主 CTA，并且 Composer 的可用状态与现有逻辑一致。

```tsx
expect(screen.getAllByRole('button', { name: '创建第一个能力通道' })).toHaveLength(1);
```

- [ ] **步骤 2：运行测试确认失败**

预期：FAIL，当前 CTA 文案与结构不同。

- [ ] **步骤 3：用 StudioEmptyState 重组空态**

保留 ProjectSetupCard、BootstrapOrchestrator、Bootcamp 和现有事件处理；只重组标题、说明、能力通道预览和 CTA 层级。

- [ ] **步骤 4：运行主工作台相关测试**

运行：`pnpm --filter @agent-studio/web exec vitest run src/components/__tests__/chat-container-first-use.test.tsx src/components/__tests__/chat-container-mobile.test.ts`  
预期：PASS。

### 任务 4：Memory、Signals 与 Mission 状态系统

**文件：**
- 修改：`packages/web/src/components/memory/MemoryHub.tsx`
- 修改：`packages/web/src/components/memory/RecallFeed.tsx`
- 修改：`packages/web/src/components/signals/SignalInboxView.tsx`
- 修改：`packages/web/src/components/signals/SignalStatsCards.tsx`
- 修改：`packages/web/src/components/mission-control/MissionControlPage.tsx`
- 修改：`packages/web/src/components/mission-control/CreateIntentCardForm.tsx`
- 测试：对应组件现有测试和新增状态测试。

- [ ] **步骤 1：为 Signals 编写 loading/empty 互斥测试**

```tsx
expect(screen.queryByText('加载中...')).toBeNull();
expect(screen.getByText('当前筛选条件下没有文章')).not.toBeNull();
```

- [ ] **步骤 2：运行测试确认失败**

运行目标测试，预期当前实现同时显示两种状态。

- [ ] **步骤 3：接入 StudioStateSurface**

Memory 保持标题和导航稳定；Signals 互斥状态；Mission 错误增加重试，并将创建表单改为可换行的 grid，而不改变提交 payload。

- [ ] **步骤 4：统一页面表面和非对称布局**

Mission 使用 `minmax(0,2fr) / minmax(300px,1fr)`；Signals 和 Memory 根据真实任务保留各自信息密度。

- [ ] **步骤 5：运行定向测试**

运行：`pnpm --filter @agent-studio/web exec vitest run src/components/signals src/components/memory src/components/mission-control`  
预期：全部 PASS。

### 任务 5：设置中心分组与可访问性

**文件：**
- 修改：`packages/web/src/components/settings/settings-nav-config.ts`
- 修改：`packages/web/src/components/settings/SettingsShell.tsx`
- 修改：`packages/web/src/components/settings/SettingsNav.tsx`
- 测试：`packages/web/src/components/settings/__tests__/SettingsShell-deep-link.test.tsx`

- [ ] **步骤 1：编写分组与标签测试**

断言四个分组存在，并且固定按钮的名称包含 section：

```tsx
expect(screen.getByRole('button', { name: '固定成员管理到侧栏' })).not.toBeNull();
```

- [ ] **步骤 2：运行测试确认失败**

预期：FAIL，当前配置没有 group，按钮名称重复。

- [ ] **步骤 3：给配置增加 group 字段并分组渲染**

保持所有 `id`、查询参数和 section 组件映射不变。

- [ ] **步骤 4：运行设置测试**

预期：PASS。

### 任务 6：登录入口品牌同步

**文件：**
- 修改：`deploy/auth-gate/server.mjs`
- 测试：检索现有 auth-gate 测试；若无则创建 `deploy/auth-gate/server.test.mjs`。

- [ ] **步骤 1：写静态结构测试**

断言表单字段、CSRF/会话逻辑和提交路径保持不变，同时新品牌类名存在。

- [ ] **步骤 2：仅修改模板 CSS 和展示文案**

缩小标题、增强登录卡层级、使用与内部应用一致的青蓝 Token；不得修改认证判断和 Cookie。

- [ ] **步骤 3：运行 auth-gate 测试**

运行：`node --test deploy/auth-gate/*.test.mjs`  
预期：PASS。

### 任务 7：全量验证与视觉 QA

**文件：**
- 生成：`docs/redesign/verification/*.png`
- 更新：`docs/redesign/STITCH_PROJECT.md`

- [ ] **步骤 1：运行 Web 定向测试**

运行：`pnpm --filter @agent-studio/web test`  
预期：全部测试通过。

- [ ] **步骤 2：运行生产构建**

运行：`pnpm --filter @agent-studio/web build`  
预期：Next.js build exit 0。

- [ ] **步骤 3：启动本地 Web 并捕获页面**

捕获 `/`、`/memory`、`/mission-hub`、`/signals`、`/settings`，保存桌面截图；API 不可用时明确记录动态数据限制。

- [ ] **步骤 4：检查移动端和暗色**

验证 390 px 宽度无横向溢出，Right Panel 使用 Sheet；暗色 Token 无透明/对比度断层。

- [ ] **步骤 5：运行规格自检**

检查 PRD 中每项验收标准，记录通过、限制或阻挡，不使用“应该通过”。
