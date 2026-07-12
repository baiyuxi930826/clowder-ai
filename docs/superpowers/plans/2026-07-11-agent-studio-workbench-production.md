# Baiyuxi Agent Studio Workbench 生产实现计划

> **面向 AI 代理的工作者：** 在当前隔离 worktree 内联执行，不调用子代理。

**目标：** 将已选定的 Stitch Workbench 原型落实到现有 Agent Studio 前端，验证后发布至 `jd.luccc.uk`。

**架构：** 保留 React、Zustand、Socket、认证、路由与数据契约，只替换共享设计令牌和各页面的产品壳层。聊天、任务、设置、记忆和编排继续使用现有功能组件，通过统一的 48px 导航轨、248px 上下文侧栏、56px 顶栏、平面工作区及按需检查器呈现。

**技术栈：** Next.js 14、React 18、Tailwind CSS 3、Vitest、现有部署脚本和 systemd 服务。

---

### 任务 1：锁定 Workbench 壳层契约

**文件：**
- 修改：`packages/web/src/components/__tests__/stitch-shell-structure.test.tsx`
- 修改：`packages/web/src/components/AppShell.tsx`

- [ ] 添加 Workbench 版本、紧凑侧栏和工作区标记断言。
- [ ] 运行 focused test，确认实现前失败。
- [ ] 添加最小 DOM 契约并确认测试通过。

### 任务 2：替换共享视觉令牌与壳层

**文件：**
- 修改：`packages/web/src/app/console-tokens.css`
- 修改：`packages/web/src/app/console-shell.css`
- 修改：`packages/web/src/stores/sidebarStore.ts`
- 修改：`packages/web/src/components/ActivityBar.tsx`
- 修改：`packages/web/src/components/ChatContainerHeader.tsx`

- [ ] 将浅青色令牌替换为 `#F6F8FA`、`#FFFFFF`、`#D0D7DE`、`#1F2328` 与唯一蓝色 `#1F6FEB`。
- [ ] 将导航轨改为 48px、默认侧栏改为 248px、顶栏改为 56px。
- [ ] 移除整页网格背景、外层大圆角、面板外边距、渐变和常驻阴影。
- [ ] 保留移动端折叠、键盘焦点和现有交互。

### 任务 3：统一任务、设置、记忆与 Mission Hub 页面

**文件：**
- 修改：`packages/web/src/components/settings/SettingsShell.tsx`
- 修改：`packages/web/src/components/memory/MemoryHub.tsx`
- 修改：`packages/web/src/app/console-shell.css`

- [ ] 设置页使用 248px 导航和无外框工作区。
- [ ] 记忆中心改为平面搜索、筛选、列表结构。
- [ ] Mission Hub 保留现有任务数据与检查器，使用紧凑列表和白色工作区。
- [ ] 任务主区压低聊天气泡装饰，工具输出与检查器保持按需展开。

### 任务 4：验证与生产发布

**文件：**
- 创建：`design-qa.md`
- 创建：`docs/redesign/verification-v3/` 中的本地截图

- [ ] 运行 focused tests 和 web build。
- [ ] 启动本地服务，在 1280x1024 检查主工作区、Mission Hub、设置和记忆中心。
- [ ] 对照 Stitch 原型完成 design QA，修复 P0-P2，并让 `design-qa.md` 结论为 passed。
- [ ] 提交并推送当前发布分支。
- [ ] 从本机执行生产部署，验证 systemd、3003/3004 和 `https://jd.luccc.uk`。
