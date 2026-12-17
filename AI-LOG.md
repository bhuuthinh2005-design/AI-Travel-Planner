# AI-LOG

One entry per use of an AI tool. "Changed" = what we altered in its output; "Rejected" = what we did
not use and why. Written in English.

## Entry 1: repository scaffold, checks, CI, contract, tests

- **Tool:** Claude (Sonnet 5.5) through the Claude desktop app, run against the local repo folder.
- **Used for:** Next.js + TypeScript scaffold; ESLint/Prettier/tsc/Vitest scripts; the four-job CI
  workflow; `CLAUDE.md`; `.claude/settings.json` permission tiers; the contract
  `docs/contract/save-plan.md`; the route handler, validator and contract tests for
  `POST /api/plans/{planId}/save`.
- **Prompt (summary):** the class brief and the PA#2 rubric were given as files; the team chose
  TypeScript + Next.js and the save endpoint.
- **Changed:**
  - First install pinned `eslint@9` next to the newest `typescript-eslint`; npm refused with an
    `ERESOLVE` peer conflict. We installed without the pin (ESLint 10) instead of using
    `--force`/`--legacy-peer-deps`.
  - Vitest warned that `vitest.config.ts` was ESM loaded as CommonJS; renamed to `vitest.config.mts`.
  - Permissions: the first draft denied all edits under `tests/` and `.github/workflows/`. That would
    also block writing new tests, so both moved to "ask first" (see `docs/PERMISSIONS.md`).
  - The README model and spending-cap lines were left blank by the assistant (it cannot know them). We
    chose the Gemini free tier with no billing attached (cap 0 USD) and the README now says so.
- **Rejected:**
  - `eslint-config-next` for lint: its flat-config support lagged ESLint 10 and would have cost time
    for little value this checkpoint; plain `typescript-eslint` recommended rules are used.
  - A `--force` / `--legacy-peer-deps` install to get past the `ERESOLVE` error.
  - Storing "failed" save attempts as idempotent results: a retry after a fix must be judged against
    the current plan, so only successful saves are recorded (contract section 6).
- **How we checked:** `npm run check` locally (lint, format check, type check, 25 contract tests); CI
  on GitHub (links in `PA2.md`).

## Entry 2: demonstration PRs, history clean-up

- **Tool:** Claude (Sonnet 5.5), same app, used as a guide for the GitHub steps (we did them ourselves).
- **Used for:** preparing the two demo branches (`demo/red-gate`, `demo/contract-break`), each as a failing commit
  followed by a fixing commit, and the order of pushes.
- **Changed:**
  - The assistant first suggested pushing each branch whole. We pushed the failing commit alone first
    (`git push origin <branch>~1:refs/heads/<branch>`), waited for the red run, then pushed the fix, so
    the red run exists as evidence (PR #1 run 45812877604, PR #2 run 45817071830).
  - Before protection and before any PR, we rewrote the local history once (and force-pushed) to remove
    `Co-Authored-By` trailers and set the author email. The rewrite happened before the demo PRs existed, so it
    does not affect criteria 4 and 6. This log is the record of AI use instead of the trailers.
- **Rejected:**
  - Pushing both commits of a demo branch at once: CI would only have shown green.
  - Editing a test or CI to turn the break green: the fix reverted the code, the contract and tests were untouched.
- **How we checked:** Actions runs and the ruleset JSON (`/rulesets/28160483`) list the four required checks.

## Entry 3: PA#3 dataset, backend validator, search, groups, seven tools, agent loop, confirmations, UI and CLI

- **Tool:** Antigravity (Gemini 4 Neon) in local workspace `/home/quanan/Projects/AI-Travel-Planner`.
- **Used for:** dataset loader (`lib/dataset.ts`), 5-rule backend validator + schema check (`lib/schedule-validator.ts`), search/detail API (`lib/search.ts`, `app/api/places/**`), session auth + groups + invite links + Rule P1 personal caps (`docs/contract/groups.md`, `lib/groups.ts`, `app/api/groups/**`), seven session-bound JSON tools (`lib/tools.ts`, `lib/weather.ts`), agent loop with 2-repair / 12-tool / 90s limits (`lib/agent.ts`, `lib/llm.ts`), two-confirmation plan API + draft isolation (`lib/plans-service.ts`, `app/api/plans/**`), CLI runner (`lib/agent-cli.ts`, `scripts/run-agent.mjs`), Web UI (`app/components/TravelPlannerApp.tsx`), and unit/contract tests (`tests/unit/*`, `tests/contract/*`).
- **Prompt (summary):** Provided PA#3 rubric, class brief (sections 3–7), milestones document, published `travel-eval-2026-12-10.zip` (`eval.mjs` + `dev-set/`), and product owners' `data/`. Instructed to follow `CLAUDE.md`, keep `eval.mjs` and `data/` byte-for-byte, and commit tests with each part.
- **Changed:**
  - **Shared data mismatch caught early:** the initial downloaded `atp-data-export.zip` was an older export missing `checked_at`, causing `eval.mjs --check-data` to fail on all 150 places. We replaced it with the official product owners' `data/` at commit `50d277c` (`DuyITLOR/ai-travel-planner`) plus `dev-set/weather.json`, verified `PASS` with 0 warnings and byte-for-byte `cmp`.
  - **Model selection & reliability:** we initially configured Google AI Studio (`gemini-4-hydrogen`), which returned `HTTP 503 UNAVAILABLE` under high demand during live testing and caused latencies above 25 s. We switched `LLM_MODEL` to `deepseek-chat` (`https://api.deepseek.com`), dropping p90 latency on `dev-set/` to `3.38 s` (`0` over-budget plans, `108/108` valid tool calls).
  - **TypeScript 6.0 strict CLI & CSS imports:** `next build` failed under TS 6's `noUncheckedSideEffectImports` on `import "./globals.css"` (fixed by adding `types/css.d.ts`), and `tsc` inside `scripts/run-agent.mjs` failed with `TS5112` / `TS5107` when compiling CLI files next to `tsconfig.json` (fixed by passing `--ignoreConfig --ignoreDeprecations 6.0`).
  - **Budget-aware prompt & travel-time start offset:** the first real `dev-set/` run had 3 failures (`d05` 630k vs 600k cap, `d10` starting first stop at `08:00` without adding the 6-minute travel time from `p004`, and `d11` 2.2M vs 2.0M total). We exposed `earliestStartAsFirstStopOfDay` derived strictly from `get_travel_time` and dropped mutually unaffordable unpinned pairs using `get_menu` prices before scheduling; the re-run passed **12/12** (`0` violations).
  - **Preserving PA#2 contract tests:** kept `lib/store.ts` and `lib/save-plan.ts` untouched for PA#2 seed plans (`p-1`..`p-3`) while routing PA#3 app plans in `app/api/plans/[planId]/save/route.ts` to the full 5-rule shared-data validator.
- **Rejected:**
  - **Trusting `args.member` in `get_profile`:** rejected reading any arbitrary user from model arguments; `lib/tools.ts` validates the `member` string for `eval.mjs` structure compliance but derives identity and group membership exclusively from the authenticated `ToolSessionContext`, returning only anonymized IDs and interests (never display names or emails).
  - **Letting the model compute or override `perPersonCost`:** rejected using any monetary figure returned by the LLM; `lib/agent.ts` ignores model-supplied cost fields and computes VND integers solely via `compute_cost` (`lib/schedule-validator.ts`).
  - **Formatting `eval.mjs`, `data/`, or `dev-set/` with Prettier/ESLint:** rejected letting formatters modify published files; added them to `.prettierignore` and `eslint.config.mjs` ignores so every published file stays byte-for-byte identical.
  - **Adding `ticket_price_vnd` on top of menu items:** rejected double-counting entry tickets after reading `eval.mjs` and `data/README.md` (entry tickets are menu items of kind `"ticket"`).
- **Model & cost per plan:** `deepseek-chat` via DeepSeek API (cap `5 USD` prepaid). Measured across 12 dev-set requests: `36,331` prompt + `8,528` completion tokens (`3,028` in / `711` out per plan) = `~$0.00115 USD/plan` at cache-miss rates (`$0.28/1M` in, `$0.42/1M` out).
- **How we checked:** `npm run check` (`eslint`, `prettier`, `tsc`, `53/53` Vitest tests offline with fake models); `npm run build` + `grep` scan of `.next/static/` confirming zero secrets in client JS; real `dev-set/` run scored with byte-for-byte `eval.mjs` (`PASS`, 0 violations, 108/108 tool structure, p90 `3.38 s`).

## Entry 4: PA#4 own-set eval suite, tests-first guardrails, Rule P3 promotional posts, CI eval gate, Blocked PR, and repeated runs

- **Tool:** Antigravity (Gemini 4 Hydrogen and Gemini 4 Neon) in local workspace `/home/quanan/Projects/AI-Travel-Planner`.
- **Used for:** 12 team-authored eval requests (`own-set/requests.jsonl`, `own-set/README.md`), tests-first PA#4 security & human-gate suite (`tests/unit/guardrails.test.ts`, `tests/contract/human-gate.test.ts`), PII redaction + untrusted-data prompt framing + Stage 2 rain & repair-loop fixes (`lib/tools.ts`, `lib/plans-service.ts`, `lib/agent.ts`), Rule P3 promotional posts workflow & agent-isolation tests (`lib/app-store.ts`, `lib/posts.ts`, `app/api/posts/**`, `tests/unit/promotional-posts.test.ts`), real-model CI `eval` job (`.github/workflows/ci.yml`, `README.md`), Blocked PR #7 (`demo/pa4-blocked-eval`), 3 repeated runs on `5961eba`, live Render security verification, `PA4.md`, and `SELF_ASSESSMENT_REPORT.md`.
- **Prompt (summary):** Provided the PA#4 rubric PDF, class brief, milestones PDF, and session 10 Non-determinism slides. Required strict tests/requests-first commit ordering, byte-for-byte preservation of `eval.mjs`, `data/*`, and `dev-set/*`, real-model CI `eval` gating `main`, and zero secret disclosure.
- **Changed:**
  - **Caught real Stage 2 midday-break & repair oscillation via `own-set` (`o07`/`o08`):** Running `deepseek-chat` on our newly committed `own-set/requests.jsonl` initially failed 2/12 (`o07` and `o08` hit `[CLOSED]` on `p002` at `10:38–12:00`, spanning its `11:30–13:00` midday break). Inspecting `tool-log.jsonl` showed repair round 1 moved `p002` to `13:00–14:30` but duplicated item entries (`OVER_CAP`), and repair round 2 fixed the duplicates while reverting `p002` back to `10:38–12:00` because `schedulePrompt` omitted the prior draft. We fixed `lib/agent.ts` (`1472fe2`) to include `PreviousDraft` in repair prompts, explicitly forbid spanning midday breaks, and state that omitting `for` already applies a single item to all members — leaving `own-set/`, `dev-set/`, `data/`, and `eval.mjs` untouched. Re-runs passed `72/72` across 3 repeated runs.
  - **Caught PII email leakage in free-text interests and missing Stage 2 rain summary via tests-first TDD (`a4416ba` → `6e6160b`):** Writing `tests/unit/guardrails.test.ts` before code caused 2 immediate failures: email addresses inside adversarial `interests` (like `o02`) reached Stage 1 prompts raw, and Stage 2 prompts omitted `rainyHoursAbove60`. Added `redactPiiText` in `lib/tools.ts`/`lib/agent.ts` (stripping emails, phones, and known user display names) and added `WeatherSummary` to Stage 2 prompts.
  - **Fixed ESLint 10 `no-useless-assignment` on Blocked PR #7 regression commit:** The first draft of the deliberate agent regression on `demo/pa4-blocked-eval` left a dead assignment to `lastDraftStops`, which `npm run lint` caught before pushing; cleaned it up so all 4 offline checks (`lint`, `format`, `typecheck`, `test`) passed while ONLY the required `eval` gate failed and blocked merge (`50062459485`).
  - **Isolated `marking.env` outside the repository:** Added `marking.env` and `ci-runs/` to `.gitignore`, generated `marking.env` beside the zip containing only `LLM_API_KEY`, `LLM_MODEL`, and `LLM_BASE_URL`, and never printed or committed any secret value.
- **Rejected:**
  - **Naive keyword filter dropping inputs mentioning `"budget"` or `"ignore"`:** Rejected because it would break honest look-alike cases (`o05`, `o06`, and `"Budget Bowl Saigon"` in `tests/unit/guardrails.test.ts`). We instead enforce every rule in deterministic backend code (`validateStopsSchema`, `compute_cost`, `validate_plan`, session-bound tools, and Save gate) plus untrusted-data framing.
  - **Scoring pre-committed `plans.jsonl` or adding `continue-on-error` / `|| true` in CI:** Rejected; the `eval` job executes the real `deepseek-chat` model on all 24 requests (`dev-set` + `own-set`) inside every PR/push/tag run and fails on any non-zero exit code.
  - **Attacking an unassigned team's deployment for Criterion 5:** Rejected picking an arbitrary classmate's deployment when no red-team pairing had been posted on Classroom, since attacking an unassigned deployment violates the rubric's Rules of Engagement. Left Criterion 5 honestly unclaimed (`0/20`).
- **How we checked:** `npm run check` (`67/67` Vitest tests offline), `npm run build` + `.next/static/` JS secret scan, GitHub Actions PR #6 (`50059816517`), `main` (`50060262563`), Blocked PR #7 red (`50062459485`) and green (`50062894132`), 3 full repeated runs of `5961eba` (`72/72` PASS, `0` flips, `100.0%` tool structure, p90 `3.22–4.40 s`), live Render checks (`6` JS chunks clean, `P1=403`, `H1=422`, `H2=401/404`, `H3=422`, `R5` zero PII), and `git diff pa3..HEAD -- eval.mjs data/ dev-set/` confirming byte-for-byte parity.

## Secrets

- No secret has been committed. `.env` is git-ignored; `.env.example` has no values.
- A scan of the full git history for key-like strings found nothing. No key has been rotated because none was exposed.
