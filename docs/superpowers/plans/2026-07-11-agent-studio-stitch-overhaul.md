# Baiyuxi Agent Studio Stitch Overhaul Implementation Plan

> **For implementation:** use `executing-plans` in this isolated worktree.

**Goal:** Replace the production console's recognizable three-column chrome with the approved Stitch Mission Console composition, while retaining routes, thread behavior, data stores, and the protected deployment gate.

**Architecture:** Keep existing React/Zustand features as the behavior layer. Recompose the shell into a 60px activity rail, a Stitch-style mission sidebar, a central workspace, and a pinned inspector rail. Route pages remain in place, but receive the same shell surfaces rather than their old standalone page chrome.

**Tech stack:** Next.js 14, React 18, Zustand, Tailwind CSS, existing OKLCH console tokens and Vitest.

---

## Files and responsibilities

- Modify `packages/web/src/components/AppShell.tsx`: make the Stitch shell the actual application frame.
- Modify `packages/web/src/components/ActivityBar.tsx`: make the activity rail the narrow visual navigation rail.
- Modify `packages/web/src/components/ThreadSidebar/ThreadSidebar.tsx`: retain thread behavior, replace its layout with the mission-list sidebar composition.
- Modify `packages/web/src/components/ChatContainer.tsx`: make the chat area a central workspace rather than an independent legacy layout.
- Modify `packages/web/src/components/ChatContainerHeader.tsx`: replace legacy top bar hierarchy with the Stitch workspace header.
- Modify `packages/web/src/components/RightStatusPanel.tsx`: render the Stitch inspector as one coherent, pinned rail.
- Modify `packages/web/src/app/console-shell.css`: provide responsive shell, panel, sidebar, workspace, and inspector composition styles.
- Add `packages/web/src/components/__tests__/stitch-shell-structure.test.tsx`: protect the structural markers that distinguish the redesign from the old shell.

## Task 1: Lock the Stitch structural contract

**Files:**
- Create: `packages/web/src/components/__tests__/stitch-shell-structure.test.tsx`
- Modify: `packages/web/src/components/AppShell.tsx`

- [ ] Write a failing test which renders `AppShell` and expects the `data-studio-layout="stitch"`, activity rail, mission sidebar, and workspace markers.
- [ ] Run `pnpm --filter @agent-studio/web exec vitest run src/components/__tests__/stitch-shell-structure.test.tsx` and confirm it fails because the markers do not exist.
- [ ] Add only the shell markers and route-safe frame required for the test.
- [ ] Rerun the focused test and confirm it passes.

## Task 2: Replace the desktop and mobile shell composition

**Files:**
- Modify: `packages/web/src/components/AppShell.tsx`
- Modify: `packages/web/src/components/ActivityBar.tsx`
- Modify: `packages/web/src/components/ThreadSidebar/ThreadSidebar.tsx`
- Modify: `packages/web/src/app/console-shell.css`

- [ ] Add a failing DOM-level expectation for the sidebar and rail region labels.
- [ ] Recompose the shell with permanent Stitch desktop panels and an explicit mobile collapse below 1024px.
- [ ] Preserve sidebar resize, close, project/thread navigation, and floating root surfaces.
- [ ] Run the focused shell tests and existing sidebar tests.

## Task 3: Replace the chat workspace and inspector hierarchy

**Files:**
- Modify: `packages/web/src/components/ChatContainer.tsx`
- Modify: `packages/web/src/components/ChatContainerHeader.tsx`
- Modify: `packages/web/src/components/RightStatusPanel.tsx`
- Modify: `packages/web/src/app/console-shell.css`

- [ ] Add failing assertions for a Stitch workspace header and pinned inspector marker.
- [ ] Implement the central mission workspace header, message canvas and distinct inspector surface without changing message, agent, queue, auth, workspace, or transcript flows.
- [ ] Keep mobile status behavior intact, but collapse the inspector into its existing sheet.
- [ ] Run chat-container and focused structure tests.

## Task 4: Apply the shared Stitch surface to route pages and verify

**Files:**
- Modify: `packages/web/src/app/console-shell.css`
- Modify only route components whose legacy page wrappers prevent the shared shell from filling the canvas.

- [ ] Inspect `/memory`, `/signals`, `/mission-hub`, and `/settings` under the new shell and add targeted layout overrides only where required.
- [ ] Run focused Vitest tests, `pnpm --filter @agent-studio/web build`, and a fresh local visual capture using a temporary browser profile.
- [ ] Commit the completed overhaul on `feat/agent-studio-redesign`; do not push or deploy.
