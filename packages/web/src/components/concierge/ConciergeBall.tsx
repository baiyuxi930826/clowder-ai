'use client';

/**
 * F229 ConciergeBall — Agent 前台入口（Layer 1）
 *
 * V1 (P0): 替换 emoji → Lead Architect PNG sprite
 * V2 (P0): 全部颜色从 OKLCH token 来，零 Tailwind 原生色
 * V3 (P1): 方圆形底座 72×72 + 角色图 64×64 + 状态指示点
 * V4 (P1): idle 态呼吸动画（4s 慢呼吸，reduced-motion 降级）
 * V5 (P1): 八态 sprite 映射 + crossfade 过渡
 * V6 (Phase E0): PetSkinContract v0 — projection-driven sprite resolution
 *
 * 交互：
 *   collapsed → toolbar（点击入口，不直接开气泡）
 *   expanded (toolbar/bubble) → collapsed（再次点击入口收起）
 *
 * z-30: same layer as toolbar + bubble (below FloatingPresentationSurface z-[35])
 * aria-expanded: true when surfaceState !== 'collapsed'
 */

import type { ConciergeBallState } from '@agent-studio/shared';
import { useConciergeStore } from '@/stores/conciergeStore';
import { AgentStudioLogo } from '../icons/AgentStudioLogo';

interface ConciergeBallProps {
  ballState: ConciergeBallState;
}

// State → indicator dot color via CSS var (V2: zero Tailwind native color)
const STATE_DOT_COLORS: Record<ConciergeBallState, string> = {
  idle: 'var(--accent-300)',
  sleeping: 'var(--neutral-400)',
  listening: 'var(--accent-500)',
  thinking: 'var(--accent-400)',
  found: 'var(--semantic-success)',
  'needs-confirmation': 'var(--semantic-warning)',
  handoff: 'var(--semantic-info)',
  error: 'var(--semantic-critical)',
};

// State → aria-label suffix
const STATE_LABELS: Record<ConciergeBallState, string> = {
  idle: '待机中',
  sleeping: '静音',
  listening: '聆听中',
  thinking: '思考中',
  found: '发现结果',
  'needs-confirmation': '需要确认',
  handoff: '传话中',
  error: '出错了',
};

export function ConciergeBall({ ballState }: ConciergeBallProps) {
  const setSurfaceState = useConciergeStore((s) => s.setSurfaceState);
  const surfaceState = useConciergeStore((s) => s.surfaceState);
  const unseenResultCount = useConciergeStore((s) => s.unseenResultCount);
  const isDragging = useConciergeStore((s) => s.isDragging);
  const setIsDragging = useConciergeStore((s) => s.setIsDragging);

  const handleClick = () => {
    // INV-P1: suppress click after drag (drag threshold ~5px in ConciergeHost)
    // isDragging stays true from onDragStop until this click handler resets it.
    if (isDragging) {
      setIsDragging(false);
      return;
    }
    // Layer 1 → Layer 2: click agent opens toolbar
    if (surfaceState === 'collapsed') {
      setSurfaceState('toolbar');
    } else {
      // Already expanded — collapse fully
      setSurfaceState('collapsed');
    }
  };

  const dotColor = STATE_DOT_COLORS[ballState] ?? 'var(--accent-300)';
  const stateLabel = STATE_LABELS[ballState] ?? ballState;
  const isExpanded = surfaceState !== 'collapsed';
  const isIdle = ballState === 'idle';

  return (
    <div aria-live="polite" aria-atomic="false" className="pointer-events-none">
      <button
        type="button"
        aria-label={`Agent 前台 — ${stateLabel}`}
        aria-expanded={isExpanded}
        aria-haspopup="dialog"
        style={{
          backgroundColor: 'var(--studio-surface-elevated)',
          boxShadow: 'var(--shadow-elevation-1)',
        }}
        className={[
          'pointer-events-auto',
          'relative flex items-center justify-center',
          'w-[72px] h-[72px]',
          // Squircle: border-radius 16px per design spec (§7)
          'rounded-2xl',
          // Bug fix: disable CSS transition + breathing animation during drag.
          // The transition on `transform` caused a visible "teleport then slide"
          // artifact when react-rnd's position prop updated after drag stop.
          isDragging ? '' : 'transition-transform duration-200',
          isIdle && !isDragging ? 'animate-[concierge-breathe_4s_ease-in-out_infinite]' : '',
          'focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--studio-accent)] focus-visible:ring-offset-2',
          'select-none',
          isDragging ? 'cursor-grabbing' : 'cursor-pointer hover:scale-105',
        ].join(' ')}
        onClick={handleClick}
      >
        <AgentStudioLogo className="h-14 w-14" />

        {/* Badge dot — shows only when unseenResultCount > 0 (quiet-badge policy §3)
            role="img" lets aria-label attach to an empty visual element */}
        {unseenResultCount > 0 && (
          <span
            role="img"
            aria-label={`${unseenResultCount} 条未读结果`}
            style={{ backgroundColor: 'var(--semantic-critical)' }}
            className={[
              'absolute -top-1 -right-1',
              'w-3 h-3 rounded-full',
              'border-2 border-[color:var(--studio-surface-elevated)]',
            ].join(' ')}
          />
        )}

        {/* State indicator dot (always shown, color varies by state) */}
        <span
          style={{ backgroundColor: dotColor }}
          className={[
            'absolute -bottom-1 -right-1',
            'w-3 h-3 rounded-full',
            'border-2 border-[color:var(--studio-surface-elevated)]',
          ].join(' ')}
          aria-hidden="true"
        />
      </button>
    </div>
  );
}
