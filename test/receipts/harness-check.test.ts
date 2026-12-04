// The verdict of a nightly run (D1a, 4 Dec): red ladder steps are results, red means the harness broke.
import { describe, expect, it } from 'vitest'
import { harnessProblems, UPLOAD_STEP } from '../../lib/receipts/harness-check.ts'
import type { ApiJob, ApiStep } from '../../lib/receipts/from-actions.ts'
import { parseArgs } from '../../lib/commands/harness-check.ts'

const SETUP = ['Checkout harness', 'Logs directory', 'Set up Node']
const LADDER = ['scaffold', 'patch', 'env', 'install', 'add', 'generate', 'typecheck', 'initialize', 'build']
const AFTER = ['start', 'smoke', 'pack', UPLOAD_STEP]

/** A cell job as the Actions API returns it; `over` sets the conclusion of single steps. */
function job(key12: string, line: string, over: Record<string, string | null> = {}, attempt = 1): ApiJob {
  const steps: ApiStep[] = [...SETUP, 'prepare', ...LADDER, ...AFTER].map((name) => ({
    name,
    status: 'completed',
    conclusion: name in over ? (over[name] ?? null) : 'success',
  }))
  return { name: `cell ${key12} ${line}`, status: 'completed', conclusion: 'success', run_attempt: attempt, steps }
}
const art = (key12: string, line: string, attempt = 1) => `cell-${key12}-${line}-a${attempt}`
const A = 'aaaaaaaaaaaa'
const B = 'bbbbbbbbbbbb'

describe('harnessProblems', () => {
  it('a module that fails typecheck, initialize or add is a result, not a harness problem', () => {
    // run 47024124020: pay-by-links red at typecheck and initialize, storage-s3 red at add, events red at smoke
    const jobs = [
      { ...job(A, 'next', { typecheck: 'failure', initialize: 'failure', build: 'skipped' }), conclusion: 'failure' },
      { ...job(B, 'next', { add: 'failure', generate: 'skipped', typecheck: 'skipped' }), conclusion: 'failure' },
      { ...job('cccccccccccc', '0.10', { smoke: 'failure' }), conclusion: 'failure' },
      { name: 'plan', status: 'completed', conclusion: 'success' },
    ]
    const arts = ['matrix-a2', art(A, 'next', 2), art(B, 'next', 2), art('cccccccccccc', '0.10', 2)]
    expect(harnessProblems(jobs, arts, 2, 3)).toEqual([])
  })

  it('an infra failure of a ladder step (network at install, a cancelled build) is a result too', () => {
    const jobs = [job(A, '0.10', { install: 'failure' }), job(B, '0.10', { build: 'cancelled' })]
    expect(harnessProblems(jobs, [art(A, '0.10'), art(B, '0.10')], 1, 2)).toEqual([])
  })

  it('a failed or skipped prepare fails the run (setup or harness inputs)', () => {
    const jobs = [
      job(A, '0.10', { prepare: 'failure' }),
      job(B, '0.10', { 'Checkout harness': 'failure', prepare: 'skipped' }),
    ]
    expect(harnessProblems(jobs, [art(A, '0.10'), art(B, '0.10')], 1, 2)).toEqual([
      `cell ${A} 0.10: prepare failure`,
      `cell ${B} 0.10: prepare skipped`,
    ])
  })

  it('a failed patch, env, pack or log upload fails the run; a skipped patch after a red scaffold does not', () => {
    const jobs = [
      job(A, 'next', { patch: 'failure', env: 'skipped' }),
      job(B, 'next', { pack: 'failure', [UPLOAD_STEP]: 'failure' }),
      job('cccccccccccc', 'next', { scaffold: 'failure', patch: 'skipped', env: 'skipped' }),
    ]
    const arts = [art(A, 'next'), art(B, 'next'), art('cccccccccccc', 'next')]
    expect(harnessProblems(jobs, arts, 1, 3)).toEqual([
      `cell ${A} next: patch failure`,
      `cell ${B} next: pack failure`,
      `cell ${B} next: ${UPLOAD_STEP} failure`,
    ])
  })

  it('a cell without its log artifact of this attempt fails the run (collect reads it)', () => {
    const jobs = [job(A, 'next'), job(B, 'next')]
    expect(harnessProblems(jobs, [art(A, 'next', 2), art(B, 'next', 1)], 2, 2)).toEqual([
      `cell ${B} next: no artifact cell-${B}-next-a2`,
    ])
  })

  it('fewer cell jobs than the plan has fails the run', () => {
    expect(harnessProblems([job(A, 'next')], [art(A, 'next')], 1, 2)).toEqual([
      'the plan has 2 cell(s), the run has 1 cell job(s)',
    ])
  })

  it('a re-run of a cell job replaces the first attempt', () => {
    const jobs = [job(A, 'next', { prepare: 'failure' }, 1), job(A, 'next', {}, 2)]
    expect(harnessProblems(jobs, [art(A, 'next')], 1, 1)).toEqual([])
  })
})

describe('yarn om harness-check arguments', () => {
  it('needs --run and --planned; --attempt defaults to 1', () => {
    expect(parseArgs(['--run', '47024124020', '--planned', '3'])).toEqual({
      run: 47024124020,
      attempt: 1,
      planned: 3,
      repo: null,
    })
    expect(parseArgs(['--run=1', '--attempt=2', '--planned=0', '--repo', 'o/r'])).toEqual({
      run: 1,
      attempt: 2,
      planned: 0,
      repo: 'o/r',
    })
    expect(parseArgs(['--run', '1'])).toBe('give --run and --planned')
    expect(parseArgs(['--run', 'x', '--planned', '1'])).toBe('--run: a number')
    expect(parseArgs(['--cells', 'a'])).toBe('unknown argument: --cells')
  })
})
