import { execFile, execFileSync } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { promisify } from 'node:util';
import type { CreatePaneOpts, PaneInfo } from './types.js';

const exec = promisify(execFile);

export interface TmuxGatewayRunner {
  run(args: string[]): Promise<{ stdout: string }>;
  runSync(args: string[]): void;
}

export interface TmuxGatewayOptions {
  tmuxBin?: string;
  runner?: TmuxGatewayRunner;
}

export interface TmuxGatewayShutdownTarget {
  closeAll(): Promise<void>;
}

/**
 * Retry tracked tmux cleanup once without aborting the wider Fastify close
 * chain. The caller receives every failure for structured logging; persistent
 * failures remain owned by the gateway and the container runtime is the final
 * process-isolation fallback.
 */
export async function closeTmuxGatewayForShutdown(
  gateway: TmuxGatewayShutdownTarget | undefined,
  onFailure?: (error: unknown, attempt: number) => void,
): Promise<void> {
  if (!gateway) return;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await gateway.closeAll();
      return;
    } catch (error) {
      try {
        onFailure?.(error, attempt);
      } catch {
        // Shutdown diagnostics must not interrupt the remaining close hooks.
      }
    }
  }
}

/** Check that a path is a regular file AND is executable */
function isExecutable(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false;
    accessSync(p, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolve the absolute path to the tmux binary.
 * Priority: AGENT_STUDIO_TMUX_PATH env → well-known Homebrew/system paths → PATH lookup.
 */
function resolveTmuxBin(): string {
  // biome-ignore lint/complexity/useLiteralKeys: process.env requires bracket notation for non-standard keys
  const envPath = process.env['AGENT_STUDIO_TMUX_PATH'];
  if (envPath && isExecutable(envPath)) return envPath;

  const candidates = [
    '/opt/homebrew/bin/tmux', // macOS ARM Homebrew
    '/usr/local/bin/tmux', // macOS Intel Homebrew / Linux manual
    '/usr/bin/tmux', // system package
  ];
  for (const p of candidates) {
    if (isExecutable(p)) return p;
  }

  // Last resort: ask the shell (execFileSync inherits PATH from current process)
  try {
    return execFileSync('/usr/bin/which', ['tmux'], { encoding: 'utf8' }).trim();
  } catch {
    throw new Error('tmux not found. Install tmux or set AGENT_STUDIO_TMUX_PATH to its absolute path.');
  }
}

function isNoServerRunningError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const details = `${error.message}\n${'stderr' in error ? String((error as { stderr?: unknown }).stderr ?? '') : ''}`;
  const normalized = details.toLowerCase();
  return (
    normalized.includes('no server running') ||
    normalized.includes('server exited unexpectedly') ||
    (normalized.includes('error connecting to') && normalized.includes('no such file or directory'))
  );
}

function isPaneNotFoundError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const details = `${error.message}\n${'stderr' in error ? String((error as { stderr?: unknown }).stderr ?? '') : ''}`;
  const normalized = details.toLowerCase();
  return (
    normalized.includes("can't find pane") ||
    normalized.includes('no such pane') ||
    normalized.includes('pane not found')
  );
}

/**
 * Manages tmux servers: one tmux server per worktree.
 * Uses CLI mode (execFile per command) — simple, reliable, and the terminal endstate.
 */
export class TmuxGateway {
  /** Absolute path to the tmux binary, resolved once at construction */
  readonly tmuxBin: string;
  private activeServers = new Set<string>();
  private readonly runner: TmuxGatewayRunner;
  private closing = false;
  private inFlight = new Set<Promise<unknown>>();
  private closeAttempt: Promise<void> | null = null;

  constructor(options: TmuxGatewayOptions = {}) {
    this.tmuxBin = options.tmuxBin ?? resolveTmuxBin();
    this.runner =
      options.runner ??
      {
        run: async (args) => {
          const { stdout } = await exec(this.tmuxBin, args);
          return { stdout };
        },
        runSync: (args) => {
          execFileSync(this.tmuxBin, args, { stdio: ['ignore', 'ignore', 'pipe'] });
        },
      };
  }

  private async runServerOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing) {
      throw new Error('TmuxGateway is closing; new server operations are not accepted.');
    }

    const pending = operation();
    this.inFlight.add(pending);
    try {
      return await pending;
    } finally {
      this.inFlight.delete(pending);
    }
  }

  /** Socket name for a worktree */
  socketName(worktreeId: string): string {
    return `agentstudio-${worktreeId}`;
  }

  private async createDetachedSession(
    sock: string,
    cwd: string,
    shell: string,
    cols: number,
    rows: number,
  ): Promise<void> {
    const newSessionArgs = ['-L', sock, 'new-session', '-d', '-x', String(cols), '-y', String(rows), '-c', cwd, shell];

    try {
      await this.runner.run(newSessionArgs);
    } catch (error) {
      if (!isNoServerRunningError(error)) throw error;
      try {
        this.runner.runSync(['-L', sock, 'kill-server']);
      } catch {
        // Stale socket / dead server is already gone — keep going.
      }
      await this.runner.run(newSessionArgs);
    }
  }

  /** Ensure a tmux server is running for this worktree */
  async ensureServer(worktreeId: string): Promise<string> {
    return this.runServerOperation(() => this.ensureServerInternal(worktreeId));
  }

  private async ensureServerInternal(worktreeId: string): Promise<string> {
    const sock = this.socketName(worktreeId);
    if (this.activeServers.has(worktreeId)) return sock;

    // Check if server already running
    try {
      await this.runner.run(['-L', sock, 'list-sessions']);
      this.activeServers.add(worktreeId);
    } catch {
      // Server not running — will be created on first createPane
    }
    return sock;
  }

  /** Create a new pane (creates session if needed) */
  async createPane(worktreeId: string, opts: CreatePaneOpts = {}): Promise<string> {
    return this.runServerOperation(() => this.createPaneInternal(worktreeId, opts));
  }

  private async createPaneInternal(worktreeId: string, opts: CreatePaneOpts): Promise<string> {
    const sock = this.socketName(worktreeId);
    const shell = opts.shell ?? process.env.SHELL ?? '/bin/zsh';
    const cwd = opts.cwd ?? process.env.HOME ?? '/tmp';
    const cols = opts.cols ?? 80;
    const rows = opts.rows ?? 24;

    if (!this.activeServers.has(worktreeId)) {
      // Create new session (this starts the tmux server)
      await this.createDetachedSession(sock, cwd, shell, cols, rows);
      this.activeServers.add(worktreeId);
    } else {
      try {
        // Add window to existing session
        await this.runner.run(['-L', sock, 'new-window', '-c', cwd, shell]);
      } catch (error) {
        if (!isNoServerRunningError(error)) throw error;
        // The server can die outside this process while the in-memory cache still
        // says it exists (for example between isolated test cases). Self-heal by
        // recreating the detached session instead of leaking the stale cache.
        await this.createDetachedSession(sock, cwd, shell, cols, rows);
      }
    }

    // Get the pane ID of the most recently created pane
    const { stdout } = await this.runner.run(['-L', sock, 'display-message', '-p', '#{pane_id}']);
    return stdout.trim();
  }

  /** List all panes for a worktree */
  async listPanes(worktreeId: string): Promise<PaneInfo[]> {
    return this.runServerOperation(() => this.listPanesInternal(worktreeId));
  }

  private async listPanesInternal(worktreeId: string): Promise<PaneInfo[]> {
    const sock = this.socketName(worktreeId);
    try {
      const { stdout } = await this.runner.run([
        '-L',
        sock,
        'list-panes',
        '-a',
        '-F',
        '#{pane_id} #{pane_pid} #{pane_width} #{pane_height}',
      ]);
      return stdout
        .trim()
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const parts = line.split(' ');
          return {
            paneId: parts[0] ?? '',
            panePid: Number(parts[1]),
            paneWidth: Number(parts[2]),
            paneHeight: Number(parts[3]),
          };
        });
    } catch {
      return []; // Server not running
    }
  }

  /** Resize a pane */
  async resizePane(worktreeId: string, paneId: string, cols: number, rows: number): Promise<void> {
    return this.runServerOperation(() => this.resizePaneInternal(worktreeId, paneId, cols, rows));
  }

  private async resizePaneInternal(worktreeId: string, paneId: string, cols: number, rows: number): Promise<void> {
    const sock = this.socketName(worktreeId);
    await this.runner.run(['-L', sock, 'resize-pane', '-t', paneId, '-x', String(cols), '-y', String(rows)]);
  }

  /** Send keys (text + Enter) to a pane */
  async sendKeys(worktreeId: string, paneId: string, text: string): Promise<void> {
    return this.runServerOperation(() => this.sendKeysInternal(worktreeId, paneId, text));
  }

  private async sendKeysInternal(worktreeId: string, paneId: string, text: string): Promise<void> {
    const sock = this.socketName(worktreeId);
    await this.runner.run(['-L', sock, 'send-keys', '-t', paneId, text, 'Enter']);
  }

  /** Capture pane content as text */
  async capturePane(worktreeId: string, paneId: string): Promise<string> {
    return this.runServerOperation(() => this.capturePaneInternal(worktreeId, paneId));
  }

  private async capturePaneInternal(worktreeId: string, paneId: string): Promise<string> {
    const sock = this.socketName(worktreeId);
    const { stdout } = await this.runner.run(['-L', sock, 'capture-pane', '-t', paneId, '-p']);
    return stdout;
  }

  /** Create an agent pane with remain-on-exit (read-only set AFTER command starts) */
  async createAgentPane(worktreeId: string, opts: CreatePaneOpts = {}): Promise<string> {
    return this.runServerOperation(() => this.createAgentPaneInternal(worktreeId, opts));
  }

  private async createAgentPaneInternal(worktreeId: string, opts: CreatePaneOpts): Promise<string> {
    const paneId = await this.createPaneInternal(worktreeId, opts);
    const sock = this.socketName(worktreeId);
    // Preserve crash scene: pane stays visible after process exits
    await this.runner.run(['-L', sock, 'set-option', '-t', paneId, 'remain-on-exit', 'on']);
    // NOTE: Do NOT set read-only here — select-pane -d blocks send-keys.
    // Callers should call setPaneReadOnly() AFTER the agent command is running.
    return paneId;
  }

  /** Execute a command in a pane via send-keys (fire-and-forget) */
  async execInPane(worktreeId: string, paneId: string, command: string): Promise<void> {
    return this.runServerOperation(() => this.execInPaneInternal(worktreeId, paneId, command));
  }

  private async execInPaneInternal(worktreeId: string, paneId: string, command: string): Promise<void> {
    const sock = this.socketName(worktreeId);
    // send-keys with literal flag to avoid tmux key interpretation
    await this.runner.run(['-L', sock, 'send-keys', '-t', paneId, command, 'Enter']);
  }

  /** Toggle pane read-only mode */
  async setPaneReadOnly(worktreeId: string, paneId: string, readOnly: boolean): Promise<void> {
    return this.runServerOperation(() => this.setPaneReadOnlyInternal(worktreeId, paneId, readOnly));
  }

  private async setPaneReadOnlyInternal(worktreeId: string, paneId: string, readOnly: boolean): Promise<void> {
    const sock = this.socketName(worktreeId);
    // -d = disable input (read-only), -e = enable input
    await this.runner.run(['-L', sock, 'select-pane', '-t', paneId, readOnly ? '-d' : '-e']);
  }

  /** Kill a specific pane */
  async killPane(worktreeId: string, paneId: string): Promise<void> {
    return this.runServerOperation(() => this.killPaneInternal(worktreeId, paneId));
  }

  private async killPaneInternal(worktreeId: string, paneId: string): Promise<void> {
    const sock = this.socketName(worktreeId);
    try {
      await this.runner.run(['-L', sock, 'kill-pane', '-t', paneId]);
    } catch (error) {
      if (isNoServerRunningError(error) || isPaneNotFoundError(error)) return;
      throw error;
    }
  }

  /** Kill the entire tmux server for a worktree */
  async destroyServer(worktreeId: string): Promise<void> {
    return this.runServerOperation(() => this.destroyServerInternal(worktreeId));
  }

  private async destroyServerInternal(worktreeId: string): Promise<void> {
    const sock = this.socketName(worktreeId);
    try {
      this.runner.runSync(['-L', sock, 'kill-server']);
    } catch (error) {
      if (!isNoServerRunningError(error)) throw error;
    }
    this.activeServers.delete(worktreeId);
  }

  /** Kill every tmux server tracked by this API process. */
  async closeAll(): Promise<void> {
    this.closing = true;
    if (this.closeAttempt) return this.closeAttempt;

    const attempt = this.closeTrackedServers();
    this.closeAttempt = attempt;
    try {
      await attempt;
    } finally {
      if (this.closeAttempt === attempt) this.closeAttempt = null;
    }
  }

  private async closeTrackedServers(): Promise<void> {
    await Promise.allSettled([...this.inFlight]);

    const errors: unknown[] = [];
    for (const worktreeId of [...this.activeServers]) {
      try {
        await this.destroyServerInternal(worktreeId);
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length > 0) {
      throw new AggregateError(errors, `Failed to close ${errors.length} tracked tmux server(s).`);
    }
  }
}
