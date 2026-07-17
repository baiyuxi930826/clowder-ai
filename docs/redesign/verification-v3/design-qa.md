# Workbench 2026 design QA

- Reference: approved Stitch Workbench screens in project `15423777973674256`.
- Viewport: 1440 x 960 desktop.
- Routes checked: `/`, `/mission-hub`, `/settings`, `/memory`.
- Visual system: cool neutral canvas, white content surfaces, Primer blue accent, compact 48px activity rail, flat 56px top bar, restrained 6-8px radii.
- Regression found and fixed: routes without the conversation sidebar were left in the grid's intrinsic middle column. `AppShell` now exposes sidebar visibility and the workspace spans columns 2 through the end when the sidebar is hidden.
- Cache safety: redesigned token and shell stylesheets use the `workbench-2026` asset query so existing PWA/browser caches do not retain the former palette or layout.
- Measured after fix: settings workspace starts at x=48, ends at x=1440, and occupies 1392px at the target viewport.
- Automated checks: 38 focused component tests passed; hard-coded-color rule tests passed; Next.js production build exited 0.

final result: passed
