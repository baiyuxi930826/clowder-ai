# Stitch Prompts

Upload these two images with the master prompt:

1. `phase-1-audit/screenshots/reference-healthcare-portal.png`
2. `phase-1-audit/screenshots/01-main-workspace.png`

Select **Web** before generation.

## Master Prompt

```text
Design a high-fidelity desktop web application for Baiyuxi Agent Studio, a personal multi-agent mission console.

Use the uploaded healthcare patient portal only as visual inspiration: calm misty blue-green environment, near-white content surfaces, asymmetric dashboard composition, large rounded sections, compact navigation, pastel semantic status rows, and a near-black high-emphasis primary action. Do not include medical content, doctors, medications, pills, healthcare metrics, or decorative healthcare objects.

The product's core objects are tasks, AI agents, conversations, evidence, artifacts, and system state. The user coordinates four capability channels: Ethan (task control and implementation), Owen (verification and review), Andy (interface and visual design), and Nora (research and context).

Create a 1440px desktop web screen showing an active conversation workspace. Keep a narrow left activity rail, a contextual thread sidebar, a flexible central conversation canvas, and a right execution-status panel. The main visual focus is the current task and the agents working on it. Include realistic Chinese UI copy.

Central area: compact page header, current mission title, conversation timeline with user and agent messages, visible tool/progress states, and a strong bottom composer with attachment, mode, @agent, voice, and send/stop actions.

Right panel: mission progress, active agents with role and elapsed time, current phase checklist, and recent artifacts. Use a 2:1 main-to-side visual hierarchy.

Design language: calm, precise, trustworthy, high-density but breathable. Use near-black primary text, cyan-teal brand actions, soft green/blue/yellow semantic surfaces, restrained shadows, 28px app surfaces, 20px major cards, 12px controls. Avoid generic SaaS templates, purple AI gradients, excessive glassmorphism, three equal marketing cards, card-inside-card nesting, and tiny gray text.

The output must feel like an operational Agent workspace rather than a marketing dashboard.
```

## Refinement Prompt: Main Workspace

```text
Refine the screen as a production desktop application, not a concept poster. Increase the information density of the conversation timeline, reduce decorative empty space, and make the current mission, active agents, running phase, and next action understandable within three seconds. Keep exactly one dominant primary action. Ensure every icon-only control has a clear tooltip/accessibility label in the component specification.
```

## Empty Workspace Prompt

```text
Create the first-use empty state for the same design system. Keep the complete application shell, but show one clear primary action: “创建第一个能力通道”. Explain in one concise sentence that capability channels can be invited into a task. Show four small role previews for Ethan, Owen, Andy, and Nora as supporting information, not competing CTAs. Keep the message composer visible but disabled until a capability channel exists.
```

## Mission Hub Prompt

```text
Create the Mission Hub screen in the same design system. Use an asymmetric two-column layout: task and suggestion list on the left, selected suggestion details on the right. Include status summary for 待审批, 执行中, 已完成; a readable compact create-task surface; tabs for 功能列表 and 依赖全景; and detail tabs for 建议详情, SOP, 线程态势. Use realistic Chinese data and show one selected P1 task with Ethan and Owen collaborating.
```

## Memory Hub Prompt

```text
Create the Memory Hub screen in the same design system. Include secondary navigation for 知识动态, 搜索, 索引状态, 健康度, 图书馆, 知识图谱. Show a populated evidence-search state with source anchors, relevance, date, and linked conversations. Keep reading density high and avoid turning every result into a large card.
```

## Settings Prompt

```text
Create the Settings > 成员管理 screen in the same design system. Group settings navigation into 成员与身份, 能力与集成, 体验, 系统与治理. Show four capability-channel rows for Ethan, Owen, Andy, and Nora with role, model/account, current availability, default status, and edit action. Use one clear “添加能力通道” action. Do not style this as a generic user-management SaaS page.
```

## Final Consistency Prompt

```text
Review all generated screens as one product. Normalize activity rail width, page header position, content margins, card radii, field heights, semantic colors, typography hierarchy, and panel shadows. Remove any medical imagery, purple gradients, marketing copy, inconsistent English UI, duplicate primary buttons, or unnecessary cards. Make the screens implementation-ready for a Next.js + Tailwind application with an existing token system.
```

