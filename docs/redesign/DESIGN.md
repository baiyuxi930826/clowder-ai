# Baiyuxi Agent Studio Design System

## Intent

Design a calm, precise Agent mission console. The interface should feel trustworthy and approachable like a modern patient portal, but its core objects are tasks, agents, conversations, evidence, and system state.

The product is a real high-density tool. Clarity, hierarchy, and state legibility take priority over decorative cards.

## Experience Principles

1. Current work first: make the active task, active agents, and next action visible.
2. Calm environment, decisive controls: use soft surfaces around high-contrast primary actions.
3. One shell, multiple jobs: Chat, Mission, Memory, Signals, and Settings share the same spatial grammar.
4. State is content: loading, empty, error, running, and offline states must look intentional.
5. Density with breathing room: use grouping and alignment instead of excessive borders.

## Color Roles

Reference palette: `#B3CBCF`, `#EAF2ED`, `#568C94`, `#A5BDB0`, `#4393B1`, `#3E5250`, `#060708`, `#DACC42`.

Translate these into semantic roles rather than using them directly in components:

- Environment canvas: misty blue-green, very low saturation.
- App surface: translucent pale aqua.
- Primary content surface: near-white.
- Raised content surface: pure or warm white.
- Primary text: near-black blue-green.
- Secondary text: muted slate-teal.
- Brand/action: clear cyan-teal.
- High-emphasis action: near-black.
- Success: soft green plus dark readable text.
- Info: soft blue plus dark readable text.
- Warning: soft yellow plus dark readable text.
- Critical: restrained red surface plus dark red text.

All runtime colors must map to existing OKLCH CSS variables.

## Typography

- Use the existing product sans stack; do not introduce Inter as a generic replacement.
- Page title: 28–32 px, 650–700 weight, compact line height.
- Section title: 18–22 px, 600–700 weight.
- Card title: 15–17 px, 600 weight.
- Body: 14 px desktop, 15–16 px mobile.
- Meta/supporting text: 12–13 px, never below accessible contrast.
- Operational numbers: tabular numerals where supported.

## Layout

### Desktop Shell

- 52–60 px Activity Bar.
- 240–300 px contextual sidebar when present.
- Flexible main canvas.
- 300–380 px details/status rail when present.
- Main content max width follows the task: chat is fluid; settings and reading surfaces use a readable maximum.

### Page Surface

- Background may use a subtle grid or soft radial wash, never both at high contrast.
- Page content sits in one dominant rounded application surface.
- Internal cards use spacing before borders.
- Use an asymmetric `2fr / 1fr` relationship for primary/secondary dashboard areas.

## Radius Scale

- Application surface: 28 px.
- Major section/card: 20 px.
- Standard card: 16 px.
- Field/button: 12 px.
- Badge/pill: full radius.

## Elevation

- Level 0: environment canvas, no shadow.
- Level 1: panels, subtle 1 px highlight or low shadow.
- Level 2: major cards and menus, soft diffused shadow.
- Level 3: modal and floating Agent surfaces only.

Avoid heavy borders around every card.

## Components

### Activity Item

- Icon plus accessible label.
- Selected state uses a pale cyan surface and dark icon, not a bright filled tile.
- Notification badge contains number or state icon.

### Context Sidebar

- Grouped sections, visible current context, compact rows.
- Search and create actions stay at the top.
- Footer holds theme/settings utilities.

### Status Card

- Status icon, label, value, optional trend, and one contextual action.
- Use semantic pastel surfaces only when the color conveys a real state.

### Agent Row

- Avatar, display name, role, current activity, status, and elapsed time.
- Never identify an Agent by color alone.

### Task Card

- Title, outcome statement, priority, owner/Agent, state, and updated time.
- Primary action appears only on selection or in the detail panel.

### Empty State

- One sentence explaining the state.
- One primary next action.
- Optional secondary help link.
- No generic illustration unless it adds product meaning.

### Loading State

- Skeleton reflects the eventual layout.
- Keep page title and navigation stable.
- Announce loading state to assistive technology.

### Error State

- Preserve available content.
- Explain what failed, what still works, and offer retry.
- Technical details are secondary and collapsible.

## Motion

- 120–180 ms for hover and selection.
- 180–260 ms for panel transitions.
- No continuous ambient motion.
- Running indicators may pulse subtly with reduced-motion fallback.

## Content Language

- Product and proper feature names may remain English: Baiyuxi Agent Studio, Mission Hub, MCP, Skill.
- Actions, statuses, descriptions, and errors default to Chinese.
- Do not mix English and Chinese within the same control group without a product reason.

## Avoid

- Medical imagery, pills, doctors, or literal healthcare data.
- Purple AI gradients.
- Three equal marketing cards.
- Excessive glass blur.
- Card-inside-card nesting.
- Tiny gray text.
- Hand-drawn SVG icons when an existing icon is available.
- Replacing the existing design-token architecture with exported inline styles.

