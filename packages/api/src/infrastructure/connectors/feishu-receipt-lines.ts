/**
 * F157: Feishu receipt ack per official four-role agent.
 */

const RECEIPT_LINES: Record<string, readonly string[]> = {
  opus: ['收到，Ethan（架构与开发）开始处理。', 'Ethan（架构与开发）会先拆边界，再给落地结果。'],
  codex: ['收到，Owen（代码审查）开始处理。', 'Owen（代码审查）会盯风险、回归和测试缺口。'],
  gemini: ['收到，Andy（前端与视觉）开始处理。', 'Andy（前端与视觉）会关注界面、交互和视觉一致性。'],
  kimi: ['收到，Nora（研究与文档）开始处理。', 'Nora（研究与文档）会梳理背景、方案和文档。'],
};

const FALLBACK_LINES: readonly string[] = ['收到，马上处理。', '看到了，稍等。', '收到。'];

/**
 * Pick a random receipt line for the given agent.
 * Falls back to generic lines for unknown agentIds.
 */
export function pickReceiptLine(agentId: string | undefined): string {
  const lines = (agentId ? RECEIPT_LINES[agentId] : undefined) ?? FALLBACK_LINES;
  return lines[Math.floor(Math.random() * lines.length)];
}
