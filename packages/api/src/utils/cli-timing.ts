import type { Span } from '@opentelemetry/api';
import { context, SpanStatusCode, trace } from '@opentelemetry/api';
import { emitOtelLog } from '../infrastructure/telemetry/otel-logger.js';
import type { CliSpawnOptions } from './cli-types.js';

export type CliTimingObservation =
  | Readonly<{ hadEvent: true; timeToFirstEventMs: number }>
  | Readonly<{ hadEvent: false }>;

export interface CliTimingObserverDeps {
  /** Test seam. Production uses a monotonic high-resolution clock. */
  now?: () => number;
  /** Best-effort observer; its result is deliberately never awaited. */
  onTiming?: (timing: CliTimingObservation) => void | PromiseLike<void>;
}

export interface CliTimingObserver {
  /** Record the first valid CLI event/activity. Later calls are no-ops. */
  recordEvent(): void;
  /** Complete once, notify the best-effort observer, and return the immutable result. */
  finish(): CliTimingObservation;
}

export interface CliSessionOutcome {
  timedOut?: boolean;
  timeoutMs?: number;
  exitCode?: number | null;
  exitSignal?: NodeJS.Signals | null;
  transportError?: unknown;
}

const monotonicNow = (): number => Number(process.hrtime.bigint()) / 1_000_000;

function notifyBestEffort(
  callback: CliTimingObserverDeps['onTiming'],
  observation: CliTimingObservation,
): void {
  if (!callback) return;
  try {
    const pending = callback(observation);
    if (pending != null) {
      void Promise.resolve(pending).catch(() => {});
    }
  } catch {
    // Telemetry observers must never affect the CLI transport result.
  }
}

export function createCliTimingObserver(deps: CliTimingObserverDeps = {}): CliTimingObserver {
  const now = deps.now ?? monotonicNow;
  const startedAt = now();
  let firstEventAt: number | undefined;
  let completed: CliTimingObservation | undefined;

  return {
    recordEvent(): void {
      if (completed !== undefined || firstEventAt !== undefined) return;
      firstEventAt = now();
    },
    finish(): CliTimingObservation {
      if (completed !== undefined) return completed;
      completed = Object.freeze(
        firstEventAt === undefined
          ? { hadEvent: false as const }
          : {
              hadEvent: true as const,
              timeToFirstEventMs: Math.max(0, firstEventAt - startedAt),
            },
      );
      notifyBestEffort(deps.onTiming, completed);
      return completed;
    },
  };
}

export function isCliTimingEvent(value: unknown, outputMode: CliSpawnOptions['outputMode']): boolean {
  if (typeof value !== 'object' || value === null) return outputMode !== 'plainText';
  const event = value as Record<string, unknown>;
  if (
    event.__tmuxPaneCreated === true ||
    event.__parseError === true ||
    event.__cliError === true ||
    event.__cliTimeout === true ||
    event.__livenessWarning === true
  ) {
    return false;
  }
  if (outputMode === 'plainText') {
    return event.__cliPlainText === true && typeof event.stdout === 'string' && event.stdout.length > 0;
  }
  return event.__cliPlainText !== true;
}

export function startCliSessionSpan(
  options: CliSpawnOptions,
  spanOptions: { timingOnly?: boolean } = {},
): Span | undefined {
  if (!options.parentSpan) return undefined;
  try {
    const tracer = trace.getTracer('agent-studio-api');
    const parentCtx = trace.setSpan(context.active(), options.parentSpan);
    return tracer.startSpan(
      'agent_studio.cli_session',
      {
        attributes: spanOptions.timingOnly
          ? {}
          : {
              'cli.command': options.command,
              'cli.arg_count': options.args.length,
              ...(options.invocationId ? { invocationId: options.invocationId } : {}),
              ...(options.cliSessionId ? { sessionId: options.cliSessionId } : {}),
            },
      },
      parentCtx,
    );
  } catch {
    return undefined;
  }
}

export function setCliSessionPid(span: Span | undefined, pid: number | undefined): void {
  if (!span || pid === undefined) return;
  try {
    span.setAttribute('cli.pid', pid);
  } catch {
    // Best-effort telemetry only.
  }
}

export function finishCliSessionSpan(
  span: Span | undefined,
  timing: CliTimingObservation,
  outcome: CliSessionOutcome,
): void {
  if (!span) return;
  try {
    span.setAttribute('cli.had_event', timing.hadEvent);
    if (timing.hadEvent) {
      span.setAttribute('cli.time_to_first_event_ms', timing.timeToFirstEventMs);
    }

    if (outcome.transportError !== undefined) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: 'CLI transport error' });
      emitOtelLog('ERROR', 'cli_session_error', { 'cli.transport_error': true }, span);
    } else if (outcome.timedOut) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: 'CLI timeout' });
      emitOtelLog('ERROR', 'cli_session_timeout', { 'cli.timeout_ms': outcome.timeoutMs ?? -1 }, span);
    } else if (outcome.exitCode !== undefined && outcome.exitCode !== null && outcome.exitCode !== 0) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: `CLI exit code ${outcome.exitCode}` });
      emitOtelLog('ERROR', 'cli_session_error', { 'cli.exit_code': outcome.exitCode }, span);
    } else if (outcome.exitSignal) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: `CLI killed by ${outcome.exitSignal}` });
      emitOtelLog('WARN', 'cli_session_killed', { 'cli.signal': outcome.exitSignal }, span);
    } else {
      span.setStatus({ code: SpanStatusCode.OK });
    }
    span.setAttribute('cli.exit_code', outcome.exitCode ?? -1);
    if (outcome.exitSignal) span.setAttribute('cli.exit_signal', outcome.exitSignal);
  } catch {
    // Attribute/export failures must not alter CLI execution.
  } finally {
    try {
      span.end();
    } catch {
      // Best-effort telemetry only.
    }
  }
}
