# Runbook: the registry

How this repository is run: the nightly install and its receipts, the jobs that keep the `data` branch current, how to rerun any of them, what a curator checks on a descriptor pull request, and the schedule.

Scope: the registry only (`modules/`, `templates/`, `policy/`, `quality/`, `harness/`, `lib/`, the workflows and the `data` branch). The site that renders the catalog, its Worker, its CMS and its release have their own runbook in their own repository. This file is documentation only: it is outside `harnessHash` (`lib/receipts/cell-key.ts`), so editing it never invalidates receipts.

Contributors read [CONTRIBUTING.md](../CONTRIBUTING.md) first. Rules for coding agents are in [AGENTS.md](../AGENTS.md). Security reports go through [SECURITY.md](../SECURITY.md).

Commands below use `gh` with `-R open-mercato/modules` and assume a login that may dispatch workflows in this repository.

## What runs where

Workflows in `.github/workflows/`:

- `validate.yml`: on every pull request. Jobs `validate` (descriptors, writes the job summary), `checks` (`yarn check`, and `yarn test` unless only `modules/` or `templates/` changed) and `build` (the emitter on day-0 data and on fixture data). Read-only token, no secrets.
- `autofix.yml` (name `autofix.ci`): on a pull request that changes `modules/**` or `templates/**`. Formats descriptors (`yarn om format modules templates`) and the autofix.ci app commits the result, forks included. It formats only; it never changes a value.
- `provenance.yml`: on a change of `yarn.lock`. Fails when a dependency loses npm provenance, trusted publishing or staged publishing.
- `watch.yml`: every 6 hours (`17 */6 * * *`), on a push to `main` that touches `modules/**`, `policy/**` or `quality/**`, and by hand. Writes to the `data` branch.
- `nightly.yml`: every night (`17 2 * * *`) and by hand. Installs modules in fresh Open Mercato apps. No secrets, `contents: read`.
- `collect.yml`: after every finished `nightly` run (`workflow_run`) and by hand. Turns the night into receipts on the `data` branch.
- `sync.yml`: Mondays (`17 4 * * 1`) and by hand. Weekly full sync, health, discovery issue.

A change to descriptors, policy or quality also goes through `watch`, which is how a merged entry reaches the data without waiting for the weekly sync.

## The data branch

Computed outputs live on the `data` branch, never in YAML on `main`. The schema of every file is in `lib/schema/data/` and the table of paths and writers is `DATA_FILES` in `lib/schema/data/index.ts`. Top level today: `builtin/`, `changes/`, `claims.json`, `facts/`, `fit/`, `health/`, `hive.json`, `lines.json`, `migrations.json`, `official-coverage.json`, `presets.json`, `radar/`, `receipts/`, `stats.json`, `sync/`.

- `lines.json`: the release lines (`0.9`, `0.10`, `next` and so on), written by `watch`. A night is planned from it.
- `receipts/<locator>.jsonl` and `receipts/_baseline.jsonl`: one JSON line per receipt, written only by `collect`. `receipts/_provisional.json` marks a night whose retry did not finish (see below).
- `changes/<yyyy-mm>.jsonl`: level and status changes, including regressions found by `collect`.
- `health/`: tier and agent policy per entry. `sync/`, `claims.json`, `stats.json`: the weekly sync.

Jobs write through `lib/sources/data-branch.ts`: fetch, `git reset --hard origin/data`, replay the whole write on the fresh tree, commit, push, three attempts. The jobs share no lock on the branch, so a rejected push is normal and the write is replayed rather than rebased. A commit message tells the writer: `chore(data): watch <iso>`, `chore(data): receipts <run id>`, `chore(data): sync <iso>`.

Read it:

```sh
gh api 'repos/open-mercato/modules/commits?sha=data&per_page=5' --jq '.[] | "\(.commit.author.date) \(.commit.message | split("\n")[0])"'
git clone --branch data --single-branch https://github.com/open-mercato/modules.git .data   # a local checkout, the default of --data
```

Nobody edits the branch by hand. A wrong value is fixed by fixing its input (a descriptor, a policy file, a rule) and rerunning the writer.

## The nightly measurement

### What it runs

1. Job `plan` runs `yarn om plan-matrix` on `main` with the data branch checked out read-only as `.data`. No module code runs. It uploads the artifact `matrix-a<n>` (`out/matrix.json`, 30 days). A cell is skipped when the last receipt with the same key (module version, integrity, Open Mercato version, `harnessHash`, Node) is confirmed and younger than 7 days (`MEMO_DAYS` in `lib/receipts/plan.ts`).
2. One job `cell <key12> <line>` per cell, at most 6 at a time, 40 minutes each. Every cell is a fresh app made by `create-mercato-app` for one release line and one starter preset (`classic` gives the main verdict, `empty` the signal `in isolation`). The baseline cell is the same app with nothing added: the row "Open Mercato itself".
3. The ladder in each cell, each rung its own GitHub step with the same `id` and `name`: `prepare`, `scaffold`, `patch`, `env`, `install`, `add`, `generate`, `typecheck`, `initialize`, `build`, `start`, `smoke`, then `pack`. The rungs are in `harness/steps.sh`; app and module code runs as the user `om-cell` without sudo, through `env -i`, with no tokens and no secrets. A cache is not used, on purpose.
4. Logs go to the artifact `cell-<key12>-<line>-a<n>` (30 days).
5. `collect.yml` starts when `nightly` finishes. It reads the status of every step from the Actions API (the only source of status), log excerpts from the artifacts, decides each cell, dispatches one retry (attempt 2, `nightly` with `attempt` and `parent`) for unconfirmed red and infra cells, waits for it and collects it in the same job. The wait is 40 to 120 minutes (`lib/receipts/gather.ts`). Then it writes receipts, runs `radar` and `health --changed` and pushes one commit to `data`.

The run title tells which run it is: `nightly a1` is the plan, `nightly a2 p<run id>` is the retry of the night `<run id>`.

Third-party module code runs only here, on `ubuntu-latest` (AGENTS.md rule 4). Never run a cell of a module from outside `@open-mercato/*` on the server or on a laptop.

### What red means

A red `nightly` run is normal. The run fails when any cell job fails, and a night with one broken module is red. The run is not the verdict; the receipt is.

- A cell state in a receipt is one of `verified`, `broken` (confirmed after a retry), `harness-red` (the baseline of that line and preset is red, so the module is not judged), `infra-error` (two infra failures, the previous state stays decisive), `quarantine` (Yarn's age gate held a dependency back, nothing is judged), `untested` and `skipped` (decided by the plan, no run). The type is `CellStatus` in `lib/schema/common.ts`.
- The first red module failure is unconfirmed. The retry either confirms `broken` or turns it into `verified` with the note `flaky`. A regression is a confirmed move from `verified` to `broken` while the baseline is green; it becomes a `receipt-transition` change.
- Infra failures (network, runner, out of memory, a step that hit its time limit) get one retry and then `infra-error`. They never count against a module.
- A red baseline turns every module cell of that line and preset into `harness-red`. Nothing is held against modules. Fix the harness (below), then rerun.

Which failures the classifier blames on the module and which on infra is in `lib/receipts/classify.ts` (first match wins; rules that blame the module come before infra). Each step has its own time limit inside `steps.sh`, 20 seconds under its `timeout-minutes` in `nightly.yml`.

### Reading a night

```sh
gh run list -R open-mercato/modules --workflow nightly.yml --limit 6
gh run view <run id> -R open-mercato/modules --json jobs --jq '[.jobs[] | select(.conclusion == "failure") | {name, failed: [.steps[] | select(.conclusion == "failure") | .name]}]'
gh run list -R open-mercato/modules --workflow collect.yml --limit 3
gh run download <run id> -R open-mercato/modules -n 'cell-<key12>-<line>-a1'   # one cell's logs
```

The receipt of a cell is its last line in `receipts/<locator>.jsonl` on `data` (`run.url` points to the run). The collect job also uploads `night-<run id>` with `out/night.json` and `out/retry.json` (30 days).

### A red baseline

1. Find the failed step and the first error: in the baseline receipt (`receipts/_baseline.jsonl` on `data`) and in its artifact.
2. Compare `.env.example` and `src/modules.ts` of the new app with the previous line. `presets.json` on `data` keeps the parsed list of modules of each starter preset.
3. If the harness needs a fix, add a patch: a script in `harness/patches/<id>.sh` (runs as `om-cell` in the app, idempotent) and an entry in `harness/lines.yml` with `applies` (a semver range of `create-mercato-app`), `why` and `ref`. The patch appears in every receipt of that range. Any change in `harness/` changes `harnessHash` and every cell runs again, on purpose.
4. Run `nightly.yml` by hand (below).

### A new Open Mercato minor

1. `watch` sees the new `latest`. Lines move by themselves: `latest` to the new minor, `previous` to the old `latest`, `next` unchanged.
2. Check the baseline of the new line in the receipts. Red: follow the section above.
3. Narrow patches the new line no longer needs (the `applies` ranges in `harness/lines.yml`).
4. Bump `@open-mercato/cli` in `package.json` in its own pull request, run `yarn test`, then `yarn om scan --builtin <new version>`. Core modules the generator could not place go into `policy/builtin-categories.yml`; a module seen only on the develop line goes there and into `policy/builtin-upcoming.yml`. The `checks` job does not read the `data` branch, so run `yarn test` once with the branch checked out as `.data`.
5. Check `radar/next.json` on `data` for the new line.

## Rerun and repair

All of these are dispatches or local commands. Check first that the input you are about to fix is on `main`: the workflows check out `main`, never a branch.

- Run tonight's plan now: `gh workflow run nightly.yml -R open-mercato/modules`. Inputs: `cells` (64 or 12 character keys, or locators, comma-separated; an explicit list ignores the memo and the cadence), `mode` (`realistic` or `early`), `preset` (`classic` or `empty`), `attempt`, `parent` (set by `collect`, leave empty by hand). Example: `gh workflow run nightly.yml -R open-mercato/modules -f cells=npm:@scope/name -f preset=classic`.
- Pre-check a release that Yarn's age gate holds back: `nightly.yml` with `mode=early`. The package is preapproved for that run only; the receipt says `harness.mode: early` and never counts for Verified.
- Collect a night again: `gh workflow run collect.yml -R open-mercato/modules -f run_id=<nightly run id>`. A night whose run id is already in the receipts ends without changes (receipts carry the id of the night, also for retried cells). A provisional night (its retry ended after the wait) is applied again once, with the retry, in place of the provisional receipts. A `collect` started by a retry run finds the night collected and ends without changes.
- Rerun watch: `gh workflow run watch.yml -R open-mercato/modules`. Rerun sync: `gh workflow run sync.yml -R open-mercato/modules`. They are idempotent writes to `data`; `watch` runs `scan`, `fit`, `radar`, `health` and `hive` after resolving lines and new versions.
- Dispatch is idempotent for the data, not free for Actions minutes. A full night is up to 256 cells (`MAX_CELLS`), 6 at a time.
- A preview receipt whose excerpt a newer classification rule reads better: `node scripts/reexcerpt.ts --data <dir> [--rule duplicate-route] [--dry-run]`. It rewrites only the excerpt of the failed step, never the class, the id or the result. A CI night is collected again instead.

### Stop the night

To stop the nightly install at once (a hostile module, an Actions bill): `gh workflow disable nightly.yml -R open-mercato/modules`. `collect` runs only after a night, so it stops with it. To stop every scheduled job, disable `watch.yml` and `sync.yml` as well. `gh workflow enable nightly.yml -R open-mercato/modules` turns it back on.

The keepalive of `watch` (every 30 days, `KEEPALIVE_DAYS` in `lib/sources/watch.ts`) calls `enable` on `nightly.yml`, `watch.yml`, `sync.yml` and `collect.yml` that are `active` or that GitHub turned off for inactivity. It leaves a workflow disabled by hand off and logs `keepalive: <file> was disabled by hand; left off`.

The dispatches described under Schedule (the site Worker, and the `cezar` timers until they are retired) start these workflows. A dispatch of a disabled workflow fails and is logged, which is harmless; to keep the logs quiet, also stop the `cezar` timer: `ssh cezar 'systemctl --user stop om-cron-nightly.timer'`.

## watch, collect, sync, provenance

- `watch` (`yarn om watch`): resolves the release lines from npm into `lines.json`, finds versions without facts, writes `out/queue.json`. Then, in one commit: `sync` of the entries watch found without a sync record or with a moved dist-tag (`needsSync`), `scan` of the built-in modules when the core changed and of the queued tarballs (Anatomy, static, no module code runs), `fit` when a line changed or a fit is pending, `radar` (exit code 2 means no fit for the next line yet; the rest still lands), `health --changed`, `hive`. Timeout 20 minutes, concurrency group `watch`, never cancelled.
- `collect` (`yarn om collect`): `--run <id> [--wait-retry] [--no-apply]` gathers from GitHub, `--bundle <file>` applies a gathered night, `--local <dir>` reads a preview run. Timeout 150 minutes, concurrency group `collect`. It stops with an error when the checkout has no `origin/data`.
- `sync` (`yarn om sync --all`, then `health --all`, then `yarn om discover`): npm, GitHub, deps.dev, OSV, downloads, stars, type and claims for every entry. Discovery proposals go to one issue titled `Discovered packages`, edited in place by the `github-actions` bot (never new comments, never automatic entries). Timeout 20 minutes, concurrency group `sync`.
- `provenance`: on a pull request or push that changes `yarn.lock`. Red means a dependency lost provenance or its source repository or branch changed. Do not merge until you know why; pin back or replace the dependency.

A red `watch`, `sync` or `collect` leaves the previous data in place. Open the failed step: a rejected push after three attempts, an API limit or a changed upstream shows there. Rerun by dispatch. If it repeats, the cause is in the code of that command, not in the data.

## Curator checklist for a descriptor pull request

For a module entry. A template entry follows [Template review checklist](../CONTRIBUTING.md#template-review-checklist) in CONTRIBUTING.

Before opening the diff:

1. The contributor ticked `I maintain this package or have the maintainer's consent`. Agents may open a pull request; a person merges it.
2. The `validate` check has finished. Read its job summary (Checks tab; there are no bot comments). At most 10 lines per entry. A failed entry names the step that stopped: schema, locator, tarball, license, texts, name, anatomy, lint, claim, built-in.
3. `checks` and `build` are green too. Branch protection requires only `validate`, so a green `validate` next to a red `checks` is still a pull request you must not merge. `checks` skips `yarn test` when only `modules/` or `templates/` changed.

The descriptor:

1. The path follows the locator: `modules/@scope/name.yml`, `modules/name.yml` or `modules/github/owner/repo.yml` (lower case). Screenshots sit in a `screenshots/` folder next to it, in the same pull request, at most 600 KB.
2. Only author fields changed. A change to a curator field (`status`, `reason`, `alternatives`, `replaces`, `renamedFrom`, `supersededBy`, `enterprise`, `featured`, `aliases`) shows as a warning `curator-fields`: merge such a pull request on its own, with a public `reason` when the status is not `active`.
3. `summary` and `whenToUse` say what the module does and when to use it, in plain English, without adjectives of quality. `whenToUse` starts with `Use when `. The `texts` step flags phrases that look like instructions to an AI model: read each flagged text and reject it when it addresses a model. A leftover `# TODO` or the text of the `create-mercato-module describe` template is an error.
4. The name is not a look-alike. A typosquat or reserved-name error stays until a curator reads it and adds the label `name-reviewed`, then re-runs the `validate` check (it reads the labels when the step runs, not from the event).
5. `github` matches `repository.url` of the npm tarball. The package has a stable version and is not deprecated or archived. The license reads consistently; a mismatch is a warning.
6. Declared `declares.hosts`, `declares.env`, `installAlso` and `scriptsRequired.reason` match what Anatomy shows. A package that needs install scripts needs an explicit reason.
7. A module that replaces a core module (`replaces`) or competes for the same module ID: read the warning; the site shows that entries compete for the slot.
8. `kind` is confirmed from the tarball. `status` other than `active` needs a `reason`.

Merge:

- `yarn om triage` lists every open pull request that is labelled `new-entry` or changes `modules/**`, one line each with a verdict. `ready` needs `validate`, `checks` and `build` green, no draft, no conflict, no file outside `modules/` and no curator fields. `hold` and `blocked` carry the reason. `yarn om triage --merge` squash-merges the ready ones after you type `yes`, each pinned to the head commit it judged, with your own `gh` login. Use `--repo <owner/name>` for another repository.
- Branch protection on `main` requires the `validate` check and a code owner review (`.github/CODEOWNERS`), and blocks force pushes.
- After the merge: `watch` runs on the push, so the entry is Listed and planned for the next night without waiting for the weekly sync. The first nightly install runs the night after. Check `gh run list -R open-mercato/modules --workflow watch.yml --limit 1` ends green.
- Report forms (`Report a module`, `OM Quality request`) apply the label `curator`; `Listing request` applies `new-entry`. OM Quality is given by people only, as a file in `quality/reviews/` against `quality/checklist/v1.md`; a revocation goes to `quality/revocations.yml`. Both change what the site shows, so merge them on their own.

## Schedule

GitHub starts the schedules of this repository rarely since the split of 1 Dec 2026. Between 27 Nov and 4 Dec the Actions API listed one `watch` and one `nightly` run with the event `schedule`, and no `sync` run. So the runs are started by a dispatch (decision D2c of 4 Dec 2026): the Cron Trigger of the site Worker (`open-mercato-site`, every 5 minutes, open-mercato/landing `src/worker/dispatch.ts`, landing#108) dispatches them on fixed UTC slots. Until its token is set and it has dispatched on its own, the timers on the server `cezar` do the same.

Cron in the workflows (UTC): `watch` `17 */6 * * *`, `nightly` `17 2 * * *`, `sync` `17 4 * * 1`. `collect` has no schedule. A run GitHub does start still counts.

| Workflow  | Worker slot (UTC)          | `cezar` timer (UTC), until retired |
| --------- | -------------------------- | ---------------------------------- |
| `watch`   | 00:30, 06:30, 12:30, 18:30 | 00:27, 06:27, 12:27, 18:27         |
| `nightly` | 02:30                      | 02:27                              |
| `sync`    | Mondays 04:30              | Mondays 04:27                      |

- **Worker:** for each slot it lists the last 5 runs of the workflow and skips the slot when any of them, of any event, was created in the last 40 minutes; otherwise it dispatches the workflow on `main`. It logs one line per slot (`[om-dispatch] modules/nightly.yml: dispatched`, `skipped, run N started at T`, `failed: <status> <body>`). Its token is the Worker secret `OM_GITHUB_DISPATCH_TOKEN`: a fine-grained token with Actions read and write on this repository and open-mercato/landing only. The site's runbook (open-mercato/landing, `docs/RUNBOOK.md`, Schedules) has how to set and check it.
- **`cezar` timers** (user systemd, `~/.config/systemd/user/`): `om-cron-watch`, `om-cron-nightly`, `om-cron-sync` start `om-cron@modules:<file>.service`, which runs `~/bin/om-cron.sh modules <file>`; `om-cron-release` belongs to the site. The script skips a slot only when GitHub created a `schedule` run in the 45 minutes before; otherwise it runs `gh workflow run`. The token is the `gh` login of the registry owner there. `cezar` holds secrets: it never runs module code (AGENTS.md rule 4); the timers only send a dispatch.

Dispatches show in the run history with the event `workflow_dispatch`, with the owner of the token as actor.

### Double runs

A GitHub `schedule` run that starts after a dispatch of the same slot is not seen by the skip rule, and the workflow runs twice. GitHub delays often exceed the gap: on 3 Dec the GitHub schedule nightly ran at 00:40 UTC (run 47005210885), `cezar` dispatched another at 02:28 (run 47019911269), and both were collected into `data`. `watch`, `sync` and `collect` queue behind their concurrency group. `nightly` has none and plans a second night (the memo skips cells already confirmed that day, but a plan made before the receipts exist does not know them), which costs a full second night of Actions minutes. After a double nightly, check for two receipts commits on `data` for the same night. Once the Worker dispatch has run for a week, removing `schedule:` from `nightly.yml` ends the doubling.

### Retire the `cezar` timers

1. The Worker secret is set and a slot logs `skipped` lines, no `failed`.
2. Disable the most frequent timer: `ssh cezar 'systemctl --user disable --now om-cron-watch.timer'`.
3. At the next watch slot the Worker logs `modules/watch.yml: dispatched` and `gh run list -R open-mercato/modules -w watch.yml -L 3` shows the run. Then disable the rest:

   ```sh
   ssh cezar 'systemctl --user disable --now om-cron-nightly.timer om-cron-sync.timer om-cron-release.timer'
   ```

4. If a slot logs `failed`, enable them again with `enable --now` on the same names and fix the token.
5. Once the timers are gone for good, delete them from this section.

Commands on `cezar` (read-only unless stated):

```sh
ssh cezar 'systemctl --user list-timers "om-cron-*" --no-pager'
ssh cezar "journalctl --user -u 'om-cron@*' --since '-2 days' --no-pager"
ssh cezar 'systemctl --user start om-cron@modules:watch.yml.service'   # fires one dispatch now (changes state)
```

## Repository setup

Settings of the repository and the organization. A person with admin rights makes them; agents and workflows never change them (the one workflow call that touches Actions state is the keepalive of `watch`, which never re-enables a workflow disabled by hand). State read with `gh api` on 4 Dec 2026:

- The repository is public. `main` is protected: the `validate` check is required, a code owner review is required (`.github/CODEOWNERS`: one owner for everything, `modules/`, `templates/`, `policy/`, `quality/`), force pushes are blocked. `data` is unprotected on purpose: only the trusted jobs write it.
- Labels: `new-entry`, `update`, `name-reviewed`, `curator`, `automated`, `discovery`. `validate` reads `name-reviewed` when it runs; `sync` adds `discovery` to its issue.
- The autofix.ci app must be installed for `autofix.yml`. The job is skipped while the repository is private.
- First-time contributors need approval to run workflows. The default workflow permission of the repository is `write`; the workflows declare their own, narrower `permissions`, so read them in the files, not in the settings.
- `watch.yml`, `nightly.yml` and `sync.yml` skip their scheduled runs, and `autofix.yml` skips its job, while the repository is private (a condition on `github.event.repository.private`). The repository is public, so these conditions no longer skip anything.

A second curator in `.github/CODEOWNERS` is still open (the file says so): with one code owner a required code owner review adds nothing.

## Incidents

First actions, in this order. None of them needs a change to the code.

1. A hostile or compromised module in the catalog: set `status: delisted` or `hold` with a public `reason` in its descriptor (a curator pull request, merged alone). If it must stop now, disable the nightly (Stop the night). Report to the people who run the site so they can release the new data. Details that should not be public go through private vulnerability reporting (SECURITY.md).
2. A suspicious pull request (instruction-like text, a package that is not the author's): do not merge; do not run its code anywhere. Static analysis only is safe anywhere. The nightly never installs content of a pull request, only entries merged to `main`.
3. The nightly is red everywhere: look at the baseline cells first (a red baseline is a harness problem, not a module problem), then at infra signs in the failed step (`ENOSPC`, `EAI_AGAIN`, `ETIMEDOUT`, runner cancelled). Rerun after the cause is gone.
4. The data looks wrong (a level moved, a receipt is missing): find the writer by the commit message on `data`, read its run, rerun the writer by dispatch. Do not edit `data` by hand. A wrong classification rule is fixed in `lib/receipts/classify.ts` (outside `harnessHash`), then `node scripts/reexcerpt.ts` for preview receipts, or collect the night again for CI receipts.
5. `data` does not exist or is empty (a deleted branch): `collect` and `validate` fail or skip Fit. Restore the branch from a clone that has it (`git push origin <local data branch>:data`, with admin rights), then rerun `watch`. Without a copy, `watch` and `sync` start a new orphan branch (`resetToRemote` in `lib/sources/data-branch.ts`); receipts and history are then lost and the nightly measures from scratch.
6. GitHub cron and the dispatches disagree (a run twice, a run missing): see Schedule.
7. A secret or a token was exposed: this repository holds none for the registry (the workflows use the job token only). The dispatch token of the site Worker (`OM_GITHUB_DISPATCH_TOKEN`) is a fine-grained token: revoke it on GitHub and set a new one on the Worker (site runbook, Schedules). The token of the `cezar` timers is the `gh` login there; revoke it on GitHub (Settings, Applications), then run `gh auth login` again on the server.
8. Cannot decide: stop the nightly (Stop the night), tell the owner in the repository's issues, and leave the data as it is.

## Preview runs (official packages only)

A cell can run in Docker on a host you control, through `harness/local/run-cell.sh`: the same `steps.sh`, step conditions and timeouts as the `cell` job. It is for debugging cells of official packages and the harness. `plan-matrix --runner preview-docker` leaves out, and `cells-local` and `run-cell.sh` refuse (exit 77), every cell that would run code from outside `@open-mercato/*`: the module, a module or `lib:` package it requires, a GitHub tarball of another owner, or a package its new app registers (AGENTS.md rule 4). Third-party cells get receipts from `nightly.yml` only.

```sh
yarn om plan-matrix --runner preview-docker [--preset classic]     # out/matrix.json
yarn om cells-local --host <user>@<docker-host> --cells <keys>     # out/preview/<run id>/
yarn om collect --local out/preview/<run id>                       # receipts into .data
yarn om cells-local --host <user>@<docker-host> --attempt 2 --parent <run id> --cells <keys>   # retry
yarn om collect --local out/preview/<run id> --local out/preview/<retry run id>
```

A preview cell has its own cell key (a `preview-docker` part), so a preview receipt never has the id of a CI receipt. Preview receipts never go to the real `data` branch: `collect` on GitHub Actions refuses a `preview-docker` night. Keep preview data in its own checkout, a copy of `.data`.

### A preview night in streams

`scripts/preview-night.sh` runs every official cell of the lines on one Docker host in parallel streams, collected into a data copy. Run it with bash, never zsh (an unquoted variable is not split into words in zsh).

```sh
N=~/om-modules-night; mkdir -p "$N/out" && cp -R <data checkout> "$N/.data"
bash scripts/preview-night.sh --data "$N/.data" --out "$N/out" --host <user>@<docker-host> --streams 2 --stagger 300
```

Flags are listed at the top of the script (`--memory`, `--preset`, `--lines`, `--plan-only`, `--force`). Each cell gets `--memory 10g` and the host must have the sum of the limits free: at 8g the build of a classic baseline lost its type check to the memory limit, so two streams need 20 GB. A step that the limit cuts short is marked `[harness] cell out of memory` and collected as infra, never as `broken`. The script refuses a host that already runs a cell container (`omcell-*`).

Each cell runs in its own container from `harness/local/Dockerfile` with `no-new-privileges` and a private network. `harness/local/cell-firewall.sh` rejects the host and the private ranges and the cloud metadata address for that network, and `run-cell.sh` probes the fence before any step; one open target and the cell does not start (exit 3). The fence is only as good as the host firewall. A throwaway VM with Docker and no other services or secrets is cleaner.

Cleanup after a session: `docker ps -a --filter name=omcell-`, `docker network ls --filter name=omcell-`, `docker volume rm om-preview-yarn-cache`, and `rm -rf` of the remote directory (`om-cells` by default).

## Migration of 24 Oct

Before 24 Oct 2026 the main verdict came from receipts of the empty preset. The first `health --changed` of the new model writes `verdictPreset: classic` into every health file and marks the level and status changes of the old model with `reason: preset-model`, so they stay out of the feeds. It runs by itself once the data holds a receipt of a new app and writes the marker `migrations.json`. To run it by hand on a data copy: `node scripts/migrate-preset-model.ts --data .data [--dry-run]`.
