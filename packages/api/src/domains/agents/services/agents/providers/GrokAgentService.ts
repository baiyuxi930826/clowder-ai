/** Grok CLI provider — single-turn streaming-json with explicit session resume. */

import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type AgentId, createAgentId } from '@agent-studio/shared';
import { getAgentModel } from '../../../../../config/agent-models.js';
import { createModuleLogger } from '../../../../../infrastructure/logger.js';
import { formatCliExitError } from '../../../../../utils/cli-format.js';
import { formatCliNotFoundError, resolveCliCommand } from '../../../../../utils/cli-resolve.js';
import { isCliError, isCliTimeout, isLivenessWarning, spawnCli } from '../../../../../utils/cli-spawn.js';
import type { CliSpawnOptions, SpawnFn } from '../../../../../utils/cli-types.js';
import { CliRawArchive } from '../../session/CliRawArchive.js';
import type { AgentMessage, AgentService, AgentServiceOptions, MessageMetadata } from '../../types.js';
import type { RawArchiveSink } from './codex-audit-hooks.js';
import { sanitizeRawEvent } from './codex-audit-hooks.js';
import {
  createGrokStreamState,
  flushGrokThinking,
  type GrokStreamState,
  transformGrokEvent,
} from './grok-event-transform.js';

const log = createModuleLogger('grok-agent');
const DEFAULT_GROK_MODEL = 'luccc-grok-4.5';

interface GrokAgentServiceOptions {
  agentId?: AgentId;
  model?: string;
  spawnFn?: SpawnFn;
  cliCommand?: string;
  tempRoot?: string;
  rawArchive?: RawArchiveSink;
}

interface PromptFile {
  dir: string;
  path: string;
}

const RESERVED_VALUE_FLAGS = new Set([
  '--single',
  '-p',
  '--prompt-file',
  '--prompt-json',
  '--system-prompt-override',
  '--model',
  '-m',
  '--resume',
  '-r',
  '--session-id',
  '-s',
  '--cwd',
  '--output-format',
]);
const RESERVED_SHORT_VALUE_FLAGS = ['-p', '-m', '-r', '-s'] as const;
const RESERVED_STANDALONE_FLAGS = new Set(['--continue', '-c', '--fork-session']);

function isReservedValueToken(part: string): boolean {
  const equalsIndex = part.indexOf('=');
  const flag = equalsIndex >= 0 ? part.slice(0, equalsIndex) : part;
  if (RESERVED_VALUE_FLAGS.has(flag)) return true;
  return RESERVED_SHORT_VALUE_FLAGS.some((shortFlag) => part.startsWith(shortFlag) && part.length > shortFlag.length);
}

function sanitizeUserArgs(rawArgs: readonly string[] | undefined): string[] {
  const parts = (rawArgs ?? []).flatMap((arg) => arg.trim().split(/\s+/).filter(Boolean));
  const result: string[] = [];
  for (let index = 0; index < parts.length; index++) {
    const part = parts[index];
    const standaloneFlag = part.includes('=') ? part.slice(0, part.indexOf('=')) : part;
    if (RESERVED_STANDALONE_FLAGS.has(standaloneFlag)) continue;
    if (isReservedValueToken(part)) {
      if (part.includes('=')) continue;
      if (index + 1 < parts.length && !parts[index + 1].startsWith('-')) index++;
      continue;
    }
    result.push(part);
  }
  return result;
}

function mergePermissionMode(args: string[], userArgs: string[]): string[] {
  return userArgs.includes('--permission-mode')
    ? [...args, ...userArgs]
    : [...args, '--permission-mode', 'bypassPermissions', ...userArgs];
}

function buildPrompt(userPrompt: string, systemPrompt?: string): string {
  if (!systemPrompt?.trim()) return userPrompt;
  return [
    '<agent-studio-system-instructions>',
    systemPrompt.trim(),
    '</agent-studio-system-instructions>',
    '',
    '<user-request>',
    userPrompt,
    '</user-request>',
  ].join('\n');
}

function createPromptFile(prompt: string, tempRoot?: string): PromptFile {
  const dir = mkdtempSync(join(tempRoot ?? tmpdir(), 'agent-studio-grok-'));
  const path = join(dir, 'prompt.md');
  writeFileSync(path, prompt, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  chmodSync(path, 0o600);
  return { dir, path };
}

function buildChildEnv(options?: AgentServiceOptions): Record<string, string | null> {
  const merged: Record<string, string | null> = {
    ...(options?.callbackEnv ?? {}),
    ...(options?.accountEnv ?? {}),
  };
  const isolatedHome =
    options?.callbackEnv?.AGENT_STUDIO_GROK_HOME ??
    options?.accountEnv?.AGENT_STUDIO_GROK_HOME ??
    process.env.AGENT_STUDIO_GROK_HOME;
  if (isolatedHome?.trim()) {
    const grokHome = isolatedHome.trim();
    merged.GROK_HOME = grokHome;
    merged.HOME = grokHome;
    merged.USERPROFILE = grokHome;
    merged.XDG_CONFIG_HOME = join(grokHome, '.config');
  }
  merged.GROK_DISABLE_AUTOUPDATER = '1';

  // Full local autonomy must not inherit the web service's public-write credentials.
  merged.GITHUB_TOKEN = null;
  merged.GH_TOKEN = null;
  merged.GITHUB_ENTERPRISE_TOKEN = null;
  merged.GIT_ASKPASS = null;
  merged.SSH_AUTH_SOCK = null;
  return merged;
}

function eventType(event: unknown): string | undefined {
  if (typeof event !== 'object' || event === null) return undefined;
  const type = (event as Record<string, unknown>).type;
  return typeof type === 'string' ? type : undefined;
}

function resolveConfiguredModel(agentId: AgentId): string {
  try {
    return getAgentModel(agentId as string);
  } catch {
    return DEFAULT_GROK_MODEL;
  }
}

interface GrokStreamContext {
  agentId: AgentId;
  metadata: MessageMetadata;
  state: GrokStreamState;
  semanticCompletionController: AbortController;
  hadCliError: boolean;
}

interface ControlEventResult {
  hadCliError: boolean;
  messages: AgentMessage[];
}

function withMetadata(message: AgentMessage, metadata: MessageMetadata): AgentMessage {
  return { ...message, metadata: { ...metadata } };
}

function mapControlEvent(event: unknown, agentId: AgentId, metadata: MessageMetadata): ControlEventResult | null {
  if (isCliTimeout(event)) {
    const diagnosticsMetadata = event.cliDiagnostics ? { ...metadata, cliDiagnostics: event.cliDiagnostics } : metadata;
    return {
      hadCliError: true,
      messages: [
        {
          type: 'system_info',
          agentId,
          content: JSON.stringify({
            type: 'timeout_diagnostics',
            silenceDurationMs: event.silenceDurationMs,
            processAlive: event.processAlive,
            lastEventType: event.lastEventType,
            firstEventAt: event.firstEventAt,
            lastEventAt: event.lastEventAt,
            cliSessionId: event.cliSessionId,
            invocationId: event.invocationId,
            rawArchivePath: event.rawArchivePath,
          }),
          metadata,
          timestamp: Date.now(),
        },
        {
          type: 'error',
          agentId,
          error: `Grok CLI 响应超时 (${Math.round(event.timeoutMs / 1000)}s)`,
          metadata: diagnosticsMetadata,
          timestamp: Date.now(),
        },
      ],
    };
  }
  if (isLivenessWarning(event)) {
    return {
      hadCliError: false,
      messages: [
        {
          type: 'system_info',
          agentId,
          content: JSON.stringify({ type: 'liveness_warning', ...event }),
          metadata,
          timestamp: Date.now(),
        },
      ],
    };
  }
  if (!isCliError(event)) return null;
  return {
    hadCliError: true,
    messages: [
      {
        type: 'error',
        agentId,
        error: formatCliExitError('Grok CLI', event),
        metadata: event.cliDiagnostics ? { ...metadata, cliDiagnostics: event.cliDiagnostics } : metadata,
        timestamp: Date.now(),
      },
    ],
  };
}

function mapProviderEvent(event: unknown, context: GrokStreamContext): AgentMessage[] {
  const messages: AgentMessage[] = [];
  const type = eventType(event);
  if (type === 'text' || type === 'end' || type === 'error') {
    const thinking = flushGrokThinking(context.agentId, context.state);
    if (thinking) messages.push(withMetadata(thinking, context.metadata));
  }

  const transformed = transformGrokEvent(event, context.agentId, context.state);
  const transformedMessages = transformed ? (Array.isArray(transformed) ? transformed : [transformed]) : [];
  for (const message of transformedMessages) {
    if (message.type === 'session_init' && message.sessionId) context.metadata.sessionId = message.sessionId;
    messages.push(withMetadata(message, context.metadata));
  }
  if (type === 'end') context.semanticCompletionController.abort();
  return messages;
}

function terminalMessages(context: GrokStreamContext): AgentMessage[] {
  const messages: AgentMessage[] = [];
  const remainingThinking = flushGrokThinking(context.agentId, context.state);
  if (remainingThinking) messages.push(withMetadata(remainingThinking, context.metadata));

  if (context.state.pendingFailureReason && !context.hadCliError && !context.state.hadTerminalError) {
    messages.push({
      type: 'error',
      agentId: context.agentId,
      error: `Grok CLI 未完成任务（${context.state.pendingFailureReason}）`,
      metadata: context.metadata,
      timestamp: Date.now(),
    });
  } else if (!context.state.sawEnd && !context.hadCliError && !context.state.hadTerminalError) {
    messages.push({
      type: 'error',
      agentId: context.agentId,
      error: 'Grok CLI 流在未收到 end 事件时结束（stream ended without semantic completion）',
      metadata: context.metadata,
      timestamp: Date.now(),
    });
  }
  messages.push({ type: 'done', agentId: context.agentId, metadata: context.metadata, timestamp: Date.now() });
  return messages;
}

async function* transformGrokStream(
  events: AsyncIterable<unknown>,
  context: GrokStreamContext,
  archiveEvent: (event: unknown) => void,
): AsyncGenerator<AgentMessage> {
  for await (const event of events) {
    archiveEvent(event);
    const control = mapControlEvent(event, context.agentId, context.metadata);
    if (control) {
      context.hadCliError ||= control.hadCliError;
      yield* control.messages;
      continue;
    }
    yield* mapProviderEvent(event, context);
  }
  yield* terminalMessages(context);
}

function buildGrokArgs(promptPath: string, model: string, options?: AgentServiceOptions): string[] {
  const args = [
    '--prompt-file',
    promptPath,
    '--model',
    model,
    '--output-format',
    'streaming-json',
    '--no-subagents',
    '--no-memory',
    '--no-auto-update',
    '--verbatim',
  ];
  if (options?.sessionId) args.push('--resume', options.sessionId);
  return mergePermissionMode(args, sanitizeUserArgs(options?.cliConfigArgs));
}

function buildCliOptions(
  command: string,
  args: string[],
  options: AgentServiceOptions | undefined,
  semanticCompletionSignal: AbortSignal,
  rawArchive: RawArchiveSink,
): CliSpawnOptions {
  return {
    command,
    args,
    ...(options?.workingDirectory ? { cwd: options.workingDirectory } : {}),
    env: buildChildEnv(options),
    ...(options?.signal ? { signal: options.signal } : {}),
    ...(options?.invocationId ? { invocationId: options.invocationId } : {}),
    ...(options?.cliSessionId ? { cliSessionId: options.cliSessionId } : {}),
    ...(options?.livenessProbe ? { livenessProbe: options.livenessProbe } : {}),
    ...(options?.parentSpan ? { parentSpan: options.parentSpan } : {}),
    ...(options?.invocationId && rawArchive.getPath
      ? { rawArchivePath: rawArchive.getPath(options.invocationId) }
      : {}),
    semanticCompletionSignal,
  };
}

export class GrokAgentService implements AgentService {
  readonly agentId: AgentId;
  private readonly model: string;
  private readonly spawnFn: SpawnFn | undefined;
  private readonly cliCommand: string;
  private readonly tempRoot: string | undefined;
  private readonly rawArchive: RawArchiveSink;

  constructor(options?: GrokAgentServiceOptions) {
    this.agentId = options?.agentId ?? createAgentId('oss-maintainer');
    this.model = options?.model ?? resolveConfiguredModel(this.agentId);
    this.spawnFn = options?.spawnFn;
    this.cliCommand = options?.cliCommand ?? process.env.AGENT_GROK_CLI_COMMAND?.trim() ?? 'grok';
    this.tempRoot = options?.tempRoot;
    this.rawArchive = options?.rawArchive ?? new CliRawArchive();
  }

  async *invoke(prompt: string, options?: AgentServiceOptions): AsyncIterable<AgentMessage> {
    const effectiveModel =
      options?.callbackEnv?.AGENT_STUDIO_GROK_MODEL_OVERRIDE?.trim() || this.model || DEFAULT_GROK_MODEL;
    const metadata: MessageMetadata = { provider: 'grok', model: effectiveModel };
    const command = this.spawnFn || options?.spawnCliOverride ? this.cliCommand : resolveCliCommand(this.cliCommand);
    if (!command) {
      yield {
        type: 'error',
        agentId: this.agentId,
        error: formatCliNotFoundError(this.cliCommand),
        metadata,
        timestamp: Date.now(),
      };
      yield { type: 'done', agentId: this.agentId, metadata, timestamp: Date.now() };
      return;
    }

    let promptFile: PromptFile | undefined;
    try {
      promptFile = createPromptFile(buildPrompt(prompt, options?.systemPrompt), this.tempRoot);
      if (options?.sessionId) {
        metadata.sessionId = options.sessionId;
        yield {
          type: 'session_init',
          agentId: this.agentId,
          sessionId: options.sessionId,
          metadata: { ...metadata },
          timestamp: Date.now(),
        };
      }
      const semanticCompletionController = new AbortController();
      const args = buildGrokArgs(promptFile.path, effectiveModel, options);
      const cliOpts = buildCliOptions(command, args, options, semanticCompletionController.signal, this.rawArchive);
      const events = options?.spawnCliOverride
        ? options.spawnCliOverride(cliOpts)
        : spawnCli(cliOpts, this.spawnFn ? { spawnFn: this.spawnFn } : undefined);
      const context: GrokStreamContext = {
        agentId: this.agentId,
        metadata,
        state: createGrokStreamState(),
        semanticCompletionController,
        hadCliError: false,
      };
      const archiveEvent = (event: unknown): void => {
        if (!options?.invocationId) return;
        this.rawArchive.append(options.invocationId, sanitizeRawEvent(event)).catch((err) => {
          log.warn({ agentId: this.agentId, invocationId: options.invocationId, err }, 'Raw archive write failed');
        });
      };
      yield* transformGrokStream(events, context, archiveEvent);
    } catch (err) {
      yield {
        type: 'error',
        agentId: this.agentId,
        error: err instanceof Error ? err.message : String(err),
        metadata,
        timestamp: Date.now(),
      };
      yield { type: 'done', agentId: this.agentId, metadata, timestamp: Date.now() };
    } finally {
      if (promptFile) {
        try {
          rmSync(promptFile.dir, { recursive: true, force: true });
        } catch (err) {
          log.warn({ agentId: this.agentId, dir: promptFile.dir, err }, 'Failed to clean Grok prompt directory');
        }
      }
    }
  }
}
