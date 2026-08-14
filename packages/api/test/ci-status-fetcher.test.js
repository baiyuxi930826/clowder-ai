// @ts-check
// Pure helper coverage for CI status interpretation. These utils used to live in the
// (now-deleted) CiCdCheckPoller; they're the single source of truth in ci-status-fetcher,
// consumed by CiCdCheckTaskSpec. The poller's stale "CI pass → trigger" contract tests were
// dropped with it — the live CI-pass/-fail wake contract is covered by cicd-check-spec.test.js.

import assert from 'node:assert';
import { describe, it } from 'node:test';
import {
  computeAggregateBucket,
  fetchPrCiStatus,
  isUnsupportedGhChecksJsonError,
  mapRollupToCheckDetails,
  normalizeBucket,
  normalizePrState,
} from '../dist/infrastructure/email/ci-status-fetcher.js';

describe('normalizePrState', () => {
  it('returns merged when mergedAt is set', () => {
    assert.strictEqual(normalizePrState('MERGED', '2026-01-01'), 'merged');
  });

  it('returns merged when state is MERGED', () => {
    assert.strictEqual(normalizePrState('MERGED', null), 'merged');
  });

  it('returns closed when state is CLOSED', () => {
    assert.strictEqual(normalizePrState('CLOSED', null), 'closed');
  });

  it('returns open for OPEN state', () => {
    assert.strictEqual(normalizePrState('OPEN', null), 'open');
  });

  it('returns open for unknown state', () => {
    assert.strictEqual(normalizePrState('UNKNOWN', null), 'open');
  });
});

describe('normalizeBucket', () => {
  it('normalizes pass/success to pass', () => {
    assert.strictEqual(normalizeBucket('pass'), 'pass');
    assert.strictEqual(normalizeBucket('success'), 'pass');
    assert.strictEqual(normalizeBucket('SUCCESS'), 'pass');
  });

  it('normalizes fail/failure/error to fail', () => {
    assert.strictEqual(normalizeBucket('fail'), 'fail');
    assert.strictEqual(normalizeBucket('failure'), 'fail');
    assert.strictEqual(normalizeBucket('error'), 'fail');
    assert.strictEqual(normalizeBucket('FAILURE'), 'fail');
  });

  it('normalizes everything else to pending', () => {
    assert.strictEqual(normalizeBucket('pending'), 'pending');
    assert.strictEqual(normalizeBucket('in_progress'), 'pending');
    assert.strictEqual(normalizeBucket('queued'), 'pending');
  });
});

describe('computeAggregateBucket', () => {
  it('returns pending for empty rollup', () => {
    assert.strictEqual(computeAggregateBucket([]), 'pending');
  });

  it('returns pass when all checks succeed', () => {
    const rollup = [
      { status: 'COMPLETED', conclusion: 'success', __typename: 'CheckRun' },
      { status: 'COMPLETED', conclusion: 'skipped', __typename: 'CheckRun' },
    ];
    assert.strictEqual(computeAggregateBucket(rollup), 'pass');
  });

  it('returns fail when any check fails', () => {
    const rollup = [
      { status: 'COMPLETED', conclusion: 'success', __typename: 'CheckRun' },
      { status: 'COMPLETED', conclusion: 'failure', __typename: 'CheckRun' },
    ];
    assert.strictEqual(computeAggregateBucket(rollup), 'fail');
  });

  it('returns pending when checks are still in progress', () => {
    const rollup = [
      { status: 'COMPLETED', conclusion: 'success', __typename: 'CheckRun' },
      { status: 'IN_PROGRESS', conclusion: '', __typename: 'CheckRun' },
    ];
    assert.strictEqual(computeAggregateBucket(rollup), 'pending');
  });

  it('handles StatusContext (commit statuses)', () => {
    const rollup = [{ status: 'failure', conclusion: '', __typename: 'StatusContext' }];
    assert.strictEqual(computeAggregateBucket(rollup), 'fail');
  });

  it('StatusContext success returns pass', () => {
    const rollup = [{ status: 'success', conclusion: '', __typename: 'StatusContext' }];
    assert.strictEqual(computeAggregateBucket(rollup), 'pass');
  });

  it('StatusContext pending returns pending', () => {
    const rollup = [{ status: 'pending', conclusion: '', __typename: 'StatusContext' }];
    assert.strictEqual(computeAggregateBucket(rollup), 'pending');
  });

  it('handles the state field emitted for StatusContext items', () => {
    const rollup = [{ state: 'FAILURE', __typename: 'StatusContext' }];
    assert.strictEqual(computeAggregateBucket(rollup), 'fail');
  });

  it('timed_out conclusion counts as failure', () => {
    const rollup = [{ status: 'COMPLETED', conclusion: 'timed_out', __typename: 'CheckRun' }];
    assert.strictEqual(computeAggregateBucket(rollup), 'fail');
  });

  it('cancelled conclusion alone is NOT a failure but also NOT a green light → pending', () => {
    // A cancelled run is a superseded non-result: not a failure (no false CI-fail), but also not a
    // success (GitHub success states = success/skipped/neutral, not cancelled). With no real positive
    // result, the PR is not green → pending (never falsely wakes a merge-gate). [砚砚 review P1]
    const rollup = [{ status: 'COMPLETED', conclusion: 'cancelled', __typename: 'CheckRun' }];
    assert.strictEqual(computeAggregateBucket(rollup), 'pending');
  });

  it('cancelled alongside a passing re-run aggregates to pass (not fail)', () => {
    // Common case: a run was superseded (cancelled) and the re-run passed.
    const rollup = [
      { status: 'COMPLETED', conclusion: 'cancelled', __typename: 'CheckRun' },
      { status: 'COMPLETED', conclusion: 'success', __typename: 'CheckRun' },
    ];
    assert.strictEqual(computeAggregateBucket(rollup), 'pass');
  });

  it('a real failure still wins over a cancelled run', () => {
    const rollup = [
      { status: 'COMPLETED', conclusion: 'cancelled', __typename: 'CheckRun' },
      { status: 'COMPLETED', conclusion: 'failure', __typename: 'CheckRun' },
    ];
    assert.strictEqual(computeAggregateBucket(rollup), 'fail');
  });

  it('failure takes priority over pending', () => {
    const rollup = [
      { status: 'IN_PROGRESS', conclusion: '', __typename: 'CheckRun' },
      { status: 'COMPLETED', conclusion: 'failure', __typename: 'CheckRun' },
    ];
    assert.strictEqual(computeAggregateBucket(rollup), 'fail');
  });
});

describe('gh pr checks compatibility', () => {
  const failedRollup = [
    {
      __typename: 'CheckRun',
      name: 'Lint',
      status: 'COMPLETED',
      conclusion: 'FAILURE',
      detailsUrl: 'https://github.com/example/repo/actions/runs/1/job/2',
      workflowName: 'CI',
    },
  ];

  it('recognizes only the old-gh unsupported --json failure', () => {
    assert.strictEqual(isUnsupportedGhChecksJsonError(new Error('unknown flag: --json')), true);
    assert.strictEqual(isUnsupportedGhChecksJsonError(new Error('unknown flag: --json-output')), false);
    assert.strictEqual(isUnsupportedGhChecksJsonError(new Error('unknown flag: --jsonish')), false);
    assert.strictEqual(isUnsupportedGhChecksJsonError(new Error('HTTP 401: Bad credentials')), false);
  });

  it('maps statusCheckRollup fields into notification check details', () => {
    assert.deepStrictEqual(mapRollupToCheckDetails(failedRollup), [
      {
        name: 'Lint',
        bucket: 'fail',
        link: 'https://github.com/example/repo/actions/runs/1/job/2',
        workflow: 'CI',
        description: undefined,
      },
    ]);
  });

  it('falls back to statusCheckRollup when old gh rejects pr checks --json', async () => {
    const calls = [];
    const warnings = [];
    const result = await fetchPrCiStatus(
      'example/repo',
      7,
      { warn: (message) => warnings.push(String(message)) },
      {
        execGh: async (args) => {
          calls.push(args);
          if (args[1] === 'view') {
            return {
              stdout: JSON.stringify({
                headRefOid: 'abc123',
                state: 'OPEN',
                mergedAt: null,
                statusCheckRollup: failedRollup,
              }),
            };
          }
          throw new Error('unknown flag: --json');
        },
      },
    );

    assert.strictEqual(calls.length, 2);
    assert.deepStrictEqual(warnings, []);
    assert.strictEqual(result?.aggregateBucket, 'fail');
    assert.deepStrictEqual(result?.checks, mapRollupToCheckDetails(failedRollup));
  });

  it('keeps warning on real gh failures instead of silently falling back', async () => {
    const warnings = [];
    const result = await fetchPrCiStatus(
      'example/repo',
      8,
      { warn: (message) => warnings.push(String(message)) },
      {
        execGh: async (args) => {
          if (args[1] === 'view') {
            return {
              stdout: JSON.stringify({
                headRefOid: 'def456',
                state: 'OPEN',
                mergedAt: null,
                statusCheckRollup: failedRollup,
              }),
            };
          }
          throw new Error('HTTP 401: Bad credentials');
        },
      },
    );

    assert.strictEqual(result?.aggregateBucket, 'fail');
    assert.deepStrictEqual(result?.checks, []);
    assert.strictEqual(warnings.length, 1);
    assert.match(warnings[0], /Bad credentials/);
  });

  it('warns when the required-check request has a real transient failure even if all-checks succeeds', async () => {
    const warnings = [];
    let checksCalls = 0;
    const result = await fetchPrCiStatus(
      'example/repo',
      9,
      { warn: (message) => warnings.push(String(message)) },
      {
        execGh: async (args) => {
          if (args[1] === 'view') {
            return {
              stdout: JSON.stringify({
                headRefOid: 'ghi789',
                state: 'OPEN',
                mergedAt: null,
                statusCheckRollup: failedRollup,
              }),
            };
          }
          checksCalls += 1;
          if (args.includes('--required')) throw new Error('HTTP 401: Bad credentials');
          return {
            stdout: JSON.stringify([
              {
                name: 'Lint',
                bucket: 'fail',
                link: 'https://github.com/example/repo/actions/runs/1/job/2',
                workflow: 'CI',
              },
            ]),
          };
        },
      },
    );

    assert.strictEqual(checksCalls, 2);
    assert.strictEqual(result?.checks[0]?.name, 'Lint');
    assert.strictEqual(warnings.length, 1);
    assert.match(warnings[0], /Bad credentials/);
  });

  it('uses JSON details returned with a nonzero failed-check exit without warning', async () => {
    const warnings = [];
    let checksCalls = 0;
    const result = await fetchPrCiStatus(
      'example/repo',
      10,
      { warn: (message) => warnings.push(String(message)) },
      {
        execGh: async (args) => {
          if (args[1] === 'view') {
            return {
              stdout: JSON.stringify({
                headRefOid: 'jkl012',
                state: 'OPEN',
                mergedAt: null,
                statusCheckRollup: failedRollup,
              }),
            };
          }
          checksCalls += 1;
          const error = new Error('Command failed with exit code 1');
          error.stdout = JSON.stringify([{ name: 'Lint', bucket: 'fail', workflow: 'CI' }]);
          throw error;
        },
      },
    );

    assert.strictEqual(checksCalls, 1);
    assert.strictEqual(result?.checks[0]?.bucket, 'fail');
    assert.deepStrictEqual(warnings, []);
  });

  it('does not treat an empty JSON error payload as recovered transport details', async () => {
    const warnings = [];
    const result = await fetchPrCiStatus(
      'example/repo',
      11,
      { warn: (message) => warnings.push(String(message)) },
      {
        execGh: async (args) => {
          if (args[1] === 'view') {
            return {
              stdout: JSON.stringify({
                headRefOid: 'mno345',
                state: 'OPEN',
                mergedAt: null,
                statusCheckRollup: failedRollup,
              }),
            };
          }
          if (args.includes('--required')) {
            const error = new Error('ECONNRESET');
            error.stdout = '[]';
            throw error;
          }
          return { stdout: JSON.stringify([{ name: 'Lint', bucket: 'fail' }]) };
        },
      },
    );

    assert.strictEqual(result?.checks[0]?.name, 'Lint');
    assert.strictEqual(warnings.length, 1);
    assert.match(warnings[0], /ECONNRESET/);
  });

  it('treats an empty required-check set as expected and falls back without warning', async () => {
    const warnings = [];
    const result = await fetchPrCiStatus(
      'example/repo',
      11,
      { warn: (message) => warnings.push(String(message)) },
      {
        execGh: async (args) => {
          if (args[1] === 'view') {
            return {
              stdout: JSON.stringify({
                headRefOid: 'mno345',
                state: 'OPEN',
                mergedAt: null,
                statusCheckRollup: failedRollup,
              }),
            };
          }
          if (args.includes('--required')) {
            const error = new Error("no required checks reported on the 'feature' branch");
            error.stdout = '[]';
            throw error;
          }
          return { stdout: JSON.stringify([{ name: 'Lint', bucket: 'fail' }]) };
        },
      },
    );

    assert.strictEqual(result?.checks[0]?.name, 'Lint');
    assert.deepStrictEqual(warnings, []);
  });
});
