// Verdict of one nightly run (decision D1a, 4 Dec): a cell that fails a ladder step is a result. collect records it in
// a receipt and the site shows it, so the cell job has `continue-on-error: true` and the run stays green. The run is
// red only when the harness itself broke: fewer cell jobs than planned, a harness step (prepare, patch, env, pack, the
// log upload) that failed, or a cell without the log artifact collect reads. The `harness` job of nightly.yml runs this.
// Status comes from the Actions API, like in collect (D11). `continue-on-error` on the job leaves the conclusion of
// every step as it was (only `continue-on-error` on a step turns its conclusion into success), so collect still sees
// the red ladder steps and still retries red cells.
import { cellArtifactName, cellJobName, parseCellJobName } from './matrix.ts'
import type { ApiJob } from './from-actions.ts'

/** The step of the cell job that uploads `cell-<key12>-<line>-a<n>` (nightly.yml). */
export const UPLOAD_STEP = 'Upload logs'
/** Harness steps whose failure fails the run; prepare must also have run (it is the first step after setup). */
export const HARNESS_CHECKED = ['prepare', 'patch', 'env', 'pack', UPLOAD_STEP] as const

/**
 * One line per harness problem of the run, [] when the harness worked for every cell. A red ladder step (scaffold to
 * smoke) is never a problem here: it is the measurement. `planned` is the cell count of the plan job.
 */
export function harnessProblems(
  jobs: readonly ApiJob[],
  artifacts: readonly string[],
  attempt: number,
  planned: number,
): string[] {
  const byName = new Map<string, { cell: { key12: string; line: string }; job: ApiJob }>()
  for (const j of jobs) {
    const cell = parseCellJobName(j.name)
    if (!cell) continue
    const k = cellJobName(cell)
    const prev = byName.get(k)?.job
    // a re-run of the same job keeps the latest attempt (as buildOutcomes does)
    if (!prev || (j.run_attempt ?? 1) >= (prev.run_attempt ?? 1)) byName.set(k, { cell, job: j })
  }
  const names = new Set(artifacts)
  const out: string[] = []
  if (byName.size !== planned) out.push(`the plan has ${planned} cell(s), the run has ${byName.size} cell job(s)`)
  for (const [name, { cell, job }] of [...byName.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const step = (s: string) => job.steps?.find((x) => x.name === s)?.conclusion ?? null
    // prepare comes right after checkout and setup-node: anything but success means the runner or the harness broke
    const prepare = step('prepare')
    if (prepare !== 'success') out.push(`${name}: prepare ${prepare ?? 'did not run'}`)
    for (const s of HARNESS_CHECKED.slice(1)) {
      const c = step(s)
      if (c === 'failure' || c === 'timed_out') out.push(`${name}: ${s} ${c}`)
    }
    const artifact = cellArtifactName(cell, attempt)
    if (!names.has(artifact)) out.push(`${name}: no artifact ${artifact}`)
  }
  return out
}
