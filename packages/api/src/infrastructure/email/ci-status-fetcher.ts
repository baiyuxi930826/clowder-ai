/**
 * #320: Standalone CI status fetcher (pure gh CLI calls — no store dependency).
 * Single source of truth for CI bucket/state interpretation, consumed by CiCdCheckTaskSpec.
 */
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { buildGhCliEnv } from '../github/gh-cli-env.js';
import type { CiBucket, CiCheckDetail, CiPollResult } from './CiCdRouter.js';

const execFileAsync = promisify(execFile);
const GH_TIMEOUT_MS = 15_000;

interface GhCommandOptions {
  readonly timeout: number;
  readonly env: NodeJS.ProcessEnv;
}

export type GhCommandRunner = (
  args: readonly string[],
  options: GhCommandOptions,
) => Promise<{ readonly stdout: string }>;

const defaultExecGh: GhCommandRunner = async (args, options) => {
  const { stdout } = await execFileAsync('gh', [...args], options);
  return { stdout: String(stdout) };
};

export interface FetchPrCiStatusOptions {
  readonly ghToken?: string;
  /** Test seam and alternate gh transport; production defaults to the local gh binary. */
  readonly execGh?: GhCommandRunner;
}

export interface GitHubStatusRollupItem {
  readonly __typename: string;
  readonly name?: string;
  readonly context?: string;
  readonly status?: string;
  readonly state?: string;
  readonly conclusion?: string;
  readonly detailsUrl?: string;
  readonly targetUrl?: string;
  readonly workflowName?: string;
  readonly description?: string;
}

type MinimalLog = {
  warn: (...args: unknown[]) => void;
  debug?: (...args: unknown[]) => void;
};

export async function fetchPrCiStatus(
  repoFullName: string,
  prNumber: number,
  log: MinimalLog,
  options: FetchPrCiStatusOptions = {},
): Promise<CiPollResult | null> {
  const execGh = options.execGh ?? defaultExecGh;
  let prViewJson: string;
  try {
    const { stdout } = await execGh(
      ['pr', 'view', String(prNumber), '-R', repoFullName, '--json', 'headRefOid,state,mergedAt,statusCheckRollup'],
      { timeout: GH_TIMEOUT_MS, env: buildGhCliEnv({ token: options.ghToken }) },
    );
    prViewJson = stdout;
  } catch (err) {
    log.warn(`[ci-status] gh pr view failed for ${repoFullName}#${prNumber}: ${String(err)}`);
    return null;
  }

  let prView: {
    headRefOid: string;
    state: string;
    mergedAt: string | null;
    statusCheckRollup: GitHubStatusRollupItem[];
  };
  try {
    prView = JSON.parse(prViewJson);
  } catch {
    log.warn(`[ci-status] Failed to parse gh pr view output for ${repoFullName}#${prNumber}`);
    return null;
  }

  const prState = normalizePrState(prView.state, prView.mergedAt);
  if (prState === 'merged' || prState === 'closed') {
    return { repoFullName, prNumber, headSha: prView.headRefOid, prState, aggregateBucket: 'pending', checks: [] };
  }

  const rollup = prView.statusCheckRollup ?? [];
  const aggregateBucket = computeAggregateBucket(rollup);

  let checks: CiCheckDetail[] = [];
  if (aggregateBucket !== 'pending') {
    checks = await fetchCheckDetails(repoFullName, prNumber, rollup, log, options, execGh);
  }

  return { repoFullName, prNumber, headSha: prView.headRefOid, prState, aggregateBucket, checks };
}

async function fetchCheckDetails(
  repoFullName: string,
  prNumber: number,
  rollup: readonly GitHubStatusRollupItem[],
  log: MinimalLog,
  options: FetchPrCiStatusOptions,
  execGh: GhCommandRunner,
): Promise<CiCheckDetail[]> {
  let priorFailureWarned = false;
  for (const requiredFlag of ['--required', '']) {
    try {
      const args = [
        'pr',
        'checks',
        String(prNumber),
        '-R',
        repoFullName,
        '--json',
        'name,bucket,link,workflow,description',
      ];
      if (requiredFlag) args.push(requiredFlag);

      const { stdout } = await execGh(args, {
        timeout: GH_TIMEOUT_MS,
        env: buildGhCliEnv({ token: options.ghToken }),
      });
      const mapped = parseGhChecksJson(stdout);

      if (mapped.length > 0) {
        if (requiredFlag && !mapped.some((c) => c.bucket === 'fail')) {
          continue;
        }
        return mapped;
      }

      if (!requiredFlag) {
        return mapped;
      }
    } catch (err) {
      if (isUnsupportedGhChecksJsonError(err)) {
        log.debug?.(
          `[ci-status] gh pr checks --json unsupported for ${repoFullName}#${prNumber}; using statusCheckRollup details`,
        );
        return mapRollupToCheckDetails(rollup);
      }

      const errorDetails = parseGhChecksErrorDetails(err);
      if (errorDetails) {
        if (requiredFlag && !errorDetails.some((c) => c.bucket === 'fail')) continue;
        return errorDetails;
      }

      if (requiredFlag) {
        if (!isNoRequiredChecksError(err)) {
          log.warn(`[ci-status] gh pr checks --required failed for ${repoFullName}#${prNumber}: ${String(err)}`);
          priorFailureWarned = true;
        }
        continue;
      }
      if (!priorFailureWarned) {
        log.warn(`[ci-status] gh pr checks failed for ${repoFullName}#${prNumber}: ${String(err)}`);
      }
      return [];
    }
  }
  return [];
}

export function isUnsupportedGhChecksJsonError(err: unknown): boolean {
  return /unknown flag:\s*--json(?=\s|$)/i.test(String(err));
}

function isNoRequiredChecksError(err: unknown): boolean {
  return /no required checks reported\b/i.test(String(err));
}

function parseGhChecksErrorDetails(err: unknown): CiCheckDetail[] | null {
  if (!err || typeof err !== 'object' || !('stdout' in err)) return null;
  const stdout = (err as { stdout?: unknown }).stdout;
  const text = typeof stdout === 'string' ? stdout : Buffer.isBuffer(stdout) ? stdout.toString('utf8') : '';
  if (!text.trim()) return null;
  try {
    const details = parseGhChecksJson(text);
    return details.length > 0 ? details : null;
  } catch {
    return null;
  }
}

function parseGhChecksJson(stdout: string): CiCheckDetail[] {
  const parsed: Array<{ name: string; bucket: string; link?: string; workflow?: string; description?: string }> =
    JSON.parse(stdout);
  if (!Array.isArray(parsed)) throw new TypeError('gh pr checks JSON output must be an array');
  return parsed.map((check) => ({
    name: check.name,
    bucket: normalizeBucket(check.bucket),
    link: check.link,
    workflow: check.workflow,
    description: check.description,
  }));
}

export function mapRollupToCheckDetails(rollup: readonly GitHubStatusRollupItem[]): CiCheckDetail[] {
  return rollup.map((item) => ({
    name: item.name ?? item.context ?? 'Unknown check',
    bucket: computeAggregateBucket([item]),
    link: item.detailsUrl ?? item.targetUrl,
    workflow: item.workflowName,
    description: item.description,
  }));
}

export function normalizePrState(state: string, mergedAt: string | null): 'open' | 'merged' | 'closed' {
  if (mergedAt || state === 'MERGED') return 'merged';
  if (state === 'CLOSED') return 'closed';
  return 'open';
}

export function normalizeBucket(bucket: string): CiBucket {
  const lower = bucket.toLowerCase();
  if (lower === 'pass' || lower === 'success') return 'pass';
  if (lower === 'fail' || lower === 'failure' || lower === 'error') return 'fail';
  return 'pending';
}

export function computeAggregateBucket(
  rollup: ReadonlyArray<{
    status?: string;
    state?: string;
    conclusion?: string;
    __typename: string;
  }>,
): CiBucket {
  if (rollup.length === 0) return 'pending';
  let hasFailure = false;
  let hasPending = false;
  let hasSuccess = false; // at least one REAL positive result (success/skipped/neutral)
  for (const item of rollup) {
    if (item.__typename === 'StatusContext') {
      const state = (item.status ?? item.state)?.toLowerCase();
      if (state === 'failure' || state === 'error') hasFailure = true;
      else if (state === 'success') hasSuccess = true;
      else hasPending = true; // pending / expected
    } else {
      const conclusion = item.conclusion?.toLowerCase();
      // 'cancelled' is a superseded/aborted NON-result: GitHub auto-cancels in-progress runs when a
      // newer commit is pushed. It is neither a failure (so it can't fire a false CI-fail) nor a
      // success — GitHub's success states are success/skipped/neutral, NOT cancelled. So a PR needs
      // at least one REAL positive result to be 'pass': [cancelled + passing-re-run] → pass, but
      // [cancelled only] → pending (never a false green light for a waiting merge-gate).
      if (conclusion === 'failure' || conclusion === 'timed_out') hasFailure = true;
      else if (conclusion === 'success' || conclusion === 'skipped' || conclusion === 'neutral') hasSuccess = true;
      else if (conclusion !== 'cancelled') hasPending = true; // in-progress / no conclusion / unknown
    }
  }
  if (hasFailure) return 'fail';
  if (hasPending) return 'pending';
  return hasSuccess ? 'pass' : 'pending'; // only cancelled / no positive result → not a green light
}
