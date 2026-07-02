import { describe, expect, it } from 'vitest';
import { parseDirection } from '../parse-direction';

// Minimal mock: alias (lowercase, no @) → agentId
const mockToAgent: Record<string, string> = {
  opus: 'opus',
  'Lead Architect': 'opus',
  codex: 'codex',
  'Code Reviewer': 'codex',
  gpt52: 'gpt52',
};

// Mock regex matching the same aliases (case-insensitive, boundary-aware)
const aliases = Object.keys(mockToAgent).sort((a, b) => b.length - a.length);
const mockRe = new RegExp(`@(${aliases.join('|')})(?=$|\\s|[,.:;!?])`, 'gi');

const getMocks = () => ({ toAgent: mockToAgent, re: mockRe });

describe('parseDirection', () => {
  it('returns null for stream origin messages', () => {
    const msg = { origin: 'stream' as const, content: '@codex hi' };
    expect(parseDirection(msg, getMocks)).toBeNull();
  });

  it('parses single @mention from callback content', () => {
    const msg = { origin: 'callback' as const, content: 'R2 修复确认\n\n@codex' };
    expect(parseDirection(msg, getMocks)).toEqual({
      type: 'mention',
      targets: ['codex'],
      arrow: '→',
    });
  });

  it('parses multiple distinct @mentions', () => {
    const msg = { origin: 'callback' as const, content: '通知\n@codex\n@gpt52' };
    const result = parseDirection(msg, getMocks);
    expect(result?.type).toBe('mention');
    expect(result?.targets).toContain('codex');
    expect(result?.targets).toContain('gpt52');
    expect(result?.targets).toHaveLength(2);
  });

  it('deduplicates same agent from different aliases', () => {
    const msg = { origin: 'callback' as const, content: '@codex @Code Reviewer' };
    expect(parseDirection(msg, getMocks)).toEqual({
      type: 'mention',
      targets: ['codex'],
      arrow: '→',
    });
  });

  it('parses crossPost direction from extra metadata', () => {
    const msg = {
      origin: 'callback' as const,
      content: 'cross post content',
      extra: { crossPost: { sourceThreadId: 'thread_abc12345xyz' } },
    };
    expect(parseDirection(msg, getMocks)).toEqual({
      type: 'crossPost',
      targets: ['abc12345'],
      arrow: '↗',
    });
  });

  it('parses whisper direction from whisperTo (highest priority)', () => {
    const msg = {
      visibility: 'whisper' as const,
      whisperTo: ['codex', 'gpt52'],
      content: '@opus secret',
    };
    expect(parseDirection(msg, getMocks)).toEqual({
      type: 'whisper',
      targets: ['codex', 'gpt52'],
      arrow: '→',
    });
  });

  it('returns null for callback with no recognized @mention', () => {
    const msg = { origin: 'callback' as const, content: 'general broadcast to all' };
    expect(parseDirection(msg, getMocks)).toBeNull();
  });

  it('returns null for messages with no origin and no whisper', () => {
    const msg = { content: 'hello world' };
    expect(parseDirection(msg, getMocks)).toBeNull();
  });

  it('parses targets from connector source.meta (F098-C2 multi_mention)', () => {
    const msg = {
      content: '## Multi-Mention 结果汇总',
      source: {
        connector: 'multi-mention-result',
        meta: { initiator: 'opus', targets: ['codex', 'gpt52', 'gemini'] },
      },
    };
    const result = parseDirection(msg, getMocks);
    expect(result).toEqual({
      type: 'mention',
      targets: ['codex', 'gpt52', 'gemini'],
      arrow: '→',
    });
  });

  it('connector source.meta.targets takes priority over content @mention parsing', () => {
    const msg = {
      origin: 'callback' as const,
      content: '@codex some content',
      source: {
        connector: 'multi-mention-result',
        meta: { targets: ['codex', 'gpt52'] },
      },
    };
    const result = parseDirection(msg, getMocks);
    // Should use meta.targets, not content parsing
    expect(result?.targets).toEqual(['codex', 'gpt52']);
  });

  it('uses extra.targetAgents when present (F098-C1)', () => {
    const msg = {
      origin: 'callback' as const,
      content: 'Review done',
      extra: { targetAgents: ['codex', 'gpt52'] },
    };
    const result = parseDirection(msg, getMocks);
    expect(result).toEqual({
      type: 'mention',
      targets: ['codex', 'gpt52'],
      arrow: '→',
    });
  });

  it('extra.targetAgents takes priority over content @mention parsing (F098-C1)', () => {
    const msg = {
      origin: 'callback' as const,
      content: '@codex some content',
      extra: { targetAgents: ['gpt52'] },
    };
    const result = parseDirection(msg, getMocks);
    expect(result?.targets).toEqual(['gpt52']);
  });

  it('filters out __co-creator__ pseudo-agent from @mention results (P1-2)', () => {
    // getMentionToAgent maps @co-creator/@co-creator to __co-creator__ — must not leak into UI
    const ownerToAgent: Record<string, string> = {
      ...mockToAgent,
      landy: '__co-creator__',
      'co-creator': '__co-creator__',
    };
    const ownerAliases = Object.keys(ownerToAgent).sort((a, b) => b.length - a.length);
    const ownerRe = new RegExp(`@(${ownerAliases.join('|')})(?=$|\\s|[,.:;!?])`, 'gi');
    const getOwnerMocks = () => ({ toAgent: ownerToAgent, re: ownerRe });

    // Only @co-creator → should return null (owner filtered out)
    const msg1 = { origin: 'callback' as const, content: '通知co-creator\n@co-creator' };
    expect(parseDirection(msg1, getOwnerMocks)).toBeNull();

    // @co-creator + @codex → only codex in targets
    const msg2 = { origin: 'callback' as const, content: '@co-creator @codex' };
    const result = parseDirection(msg2, getOwnerMocks);
    expect(result?.targets).toEqual(['codex']);
  });
});
