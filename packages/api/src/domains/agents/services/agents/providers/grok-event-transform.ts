import type { AgentId } from '@agent-studio/shared';
import type { AgentMessage } from '../../types.js';

const MAX_THINKING_CHARS = 12_000;

export interface GrokStreamState {
  thoughtBuffer: string;
  thoughtTruncated: boolean;
  sawText: boolean;
  sawEnd: boolean;
  stopReason?: string;
  pendingFailureReason?: string;
  hadTerminalError: boolean;
}

export function createGrokStreamState(): GrokStreamState {
  return {
    thoughtBuffer: '',
    thoughtTruncated: false,
    sawText: false,
    sawEnd: false,
    hadTerminalError: false,
  };
}

function stringField(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function appendThought(state: GrokStreamState, chunk: string): void {
  const remaining = MAX_THINKING_CHARS - state.thoughtBuffer.length;
  if (remaining <= 0) {
    state.thoughtTruncated = true;
    return;
  }
  state.thoughtBuffer += chunk.slice(0, remaining);
  if (chunk.length > remaining) state.thoughtTruncated = true;
}

export function flushGrokThinking(agentId: AgentId, state: GrokStreamState): AgentMessage | null {
  if (!state.thoughtBuffer) return null;
  const text = state.thoughtBuffer;
  const truncated = state.thoughtTruncated;
  state.thoughtBuffer = '';
  state.thoughtTruncated = false;
  return {
    type: 'system_info',
    agentId,
    content: JSON.stringify({ type: 'thinking', agentId, text, truncated }),
    timestamp: Date.now(),
  };
}

export function transformGrokEvent(
  event: unknown,
  agentId: AgentId,
  state: GrokStreamState,
): AgentMessage | AgentMessage[] | null {
  if (typeof event !== 'object' || event === null) return null;
  const record = event as Record<string, unknown>;
  const type = stringField(record, 'type');
  if (!type) return null;

  if (type === 'thought') {
    const data = stringField(record, 'data');
    if (!data) return null;
    appendThought(state, data);
    return null;
  }

  if (type === 'text') {
    const data = stringField(record, 'data');
    if (!data) return null;
    state.sawText = true;
    return {
      type: 'text',
      agentId,
      content: data,
      textMode: 'append',
      timestamp: Date.now(),
    };
  }

  if (type === 'max_turns_reached') {
    state.pendingFailureReason = 'max_turns_reached';
    return {
      type: 'system_info',
      agentId,
      content: JSON.stringify({ type: 'provider_signal', provider: 'grok', reason: 'max_turns_reached' }),
      timestamp: Date.now(),
    };
  }

  if (type === 'error') {
    const message = stringField(record, 'message') ?? stringField(record, 'data') ?? 'unknown Grok stream error';
    state.hadTerminalError = true;
    return {
      type: 'error',
      agentId,
      error: `Grok CLI 流错误：${message}`,
      timestamp: Date.now(),
    };
  }

  if (type !== 'end') return null;

  state.sawEnd = true;
  const stopReason = stringField(record, 'stopReason') ?? 'unknown';
  state.stopReason = stopReason;
  const sessionId = stringField(record, 'sessionId');
  const result: AgentMessage[] = [];

  if (sessionId) {
    result.push({
      type: 'session_init',
      agentId,
      sessionId,
      timestamp: Date.now(),
    });
  }

  if (stopReason !== 'EndTurn') {
    state.hadTerminalError = true;
    result.push({
      type: 'error',
      agentId,
      error: `Grok CLI 未正常完成（stopReason=${stopReason}）`,
      timestamp: Date.now(),
    });
  }

  return result;
}
