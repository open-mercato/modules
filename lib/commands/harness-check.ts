// `yarn om harness-check --run <id> --attempt <n> --planned <n>` (decision D1a, 4 Dec): the last job of nightly.yml.
// A red ladder step of a cell is a result (collect writes its receipt) and keeps the run green; this check fails the run
// only when the harness broke for some cell (lib/receipts/harness-check.ts). Reads the Actions API only, never the
// cell artifacts, so no module output reaches this job.
import { appendFileSync } from 'node:fs'
import type { CommandContext } from '../cli.ts'
import { EXIT_ENV, EXIT_OK, EXIT_VALIDATION } from '../cli.ts'
import { githubActionsApi, listRunArtifacts } from '../receipts/actions-api.ts'
import { harnessProblems } from '../receipts/harness-check.ts'

export const description = 'fail a nightly run only when the harness broke, not when a module failed'

interface Options {
  run: number
  attempt: number
  planned: number
  repo: string | null
}

export function parseArgs(args: string[]): Options | string {
  const o: Partial<Options> & { repo: string | null } = { repo: null }
  for (let i = 0; i < args.length; i++) {
    const a = args[i] as string
    const eq = a.indexOf('=')
    const key = eq > 0 ? a.slice(0, eq) : a
    const v = eq > 0 ? a.slice(eq + 1) : args[++i]
    if (key === '--repo') {
      if (!v) return '--repo needs a value'
      o.repo = v
      continue
    }
    if (key !== '--run' && key !== '--attempt' && key !== '--planned') return `unknown argument: ${a}`
    if (!v || !/^\d+$/.test(v)) return `${key}: a number`
    if (key === '--run') o.run = Number(v)
    else if (key === '--attempt') o.attempt = Number(v)
    else o.planned = Number(v)
  }
  if (o.run === undefined || o.planned === undefined) return 'give --run and --planned'
  return { run: o.run, attempt: o.attempt ?? 1, planned: o.planned, repo: o.repo }
}

export default async function harnessCheck(ctx: CommandContext): Promise<number> {
  const o = parseArgs(ctx.args)
  if (typeof o === 'string') {
    console.error(`om harness-check: ${o}`)
    return EXIT_ENV
  }
  const repo = o.repo ?? process.env.GITHUB_REPOSITORY
  const token = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
  if (!repo || !token) {
    console.error('om harness-check: needs GITHUB_REPOSITORY (or --repo) and GH_TOKEN')
    return EXIT_ENV
  }
  const jobs = await githubActionsApi({ repo, token }).listJobs(o.run)
  const artifacts = await listRunArtifacts({ repo, token }, o.run)
  const problems = harnessProblems(jobs, artifacts, o.attempt, o.planned)
  const lines =
    problems.length === 0
      ? [`harness ok for ${o.planned} cell(s); red ladder steps are results, collect writes them to the receipts`]
      : [`harness broke in run ${o.run}:`, ...problems]
  for (const l of lines) {
    if (problems.length > 0) console.error(l)
    else console.log(l)
  }
  const file = process.env.GITHUB_STEP_SUMMARY
  if (file) appendFileSync(file, lines.map((l) => `- ${l}\n`).join(''))
  return problems.length === 0 ? EXIT_OK : EXIT_VALIDATION
}
