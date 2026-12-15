# AI Travel Planner

Group trip planner for Ho Chi Minh City (class project CSC13114, class 23KTPM1). An agent builds a
schedule and spending plan through seven JSON tools; plain code computes cost and validates.
Data credits: OpenStreetMap (ODbL / OSRM), Wikimedia Commons, Open-Meteo (CC BY 4.0).

## Quick start

```bash
git clone https://github.com/bhuuthinh2005-design/AI-Travel-Planner.git && cd AI-Travel-Planner
npm ci            # Node 22, see .nvmrc
npm run check     # lint + format check + type check + tests (offline, no network calls)
npm run build     # Next.js production build
npm run start     # serve production build
```

## Checks: one command each (CI runs exactly these)

| Check        | Command                | CI job      |
| ------------ | ---------------------- | ----------- |
| Lint         | `npm run lint`         | `lint`      |
| Format check | `npm run format:check` | `format`    |
| Type check   | `npm run typecheck`    | `typecheck` |
| Tests        | `npm test`             | `test`      |
| All of them  | `npm run check`        | (all jobs)  |

`npm run format` rewrites files to the Prettier style. `main` is protected: the four jobs above are
required status checks, so a pull request cannot merge while any of them is red.

## Shared place data

- **Dataset version:** Product owners' `data/` at commit `50d277c` (2026-12-09) from
  [DuyITLOR/ai-travel-planner](https://github.com/DuyITLOR/ai-travel-planner/tree/50d277c/data)
  (150 checked places, 602 menu items, 150×150 motorbike travel-time matrix), plus `dev-set/weather.json`
  (Open-Meteo frozen forecast from 2026-12-09) copied byte-for-byte into `data/weather.json`.
- Verify dataset integrity: `node eval.mjs --data data --check-data` (`PASS`, 0 warnings).

## Agent CLI command and eval

One command runs the agent over any data folder and JSONL requests file, reading weather strictly
from `<data-dir>/weather.json` (never the live forecast), and writes `plans.jsonl` and
`tool-log.jsonl`:

```bash
npm run agent -- --data data --requests dev-set/requests.jsonl --out runs/dev
```

Score a run with the published `eval.mjs`:

```bash
node eval.mjs --data data --requests dev-set/requests.jsonl \
  --plans runs/dev/plans.jsonl --tools runs/dev/tool-log.jsonl
```

Latest committed dev-set run (`runs/dev/`, model `deepseek-chat`): **PASS** — 12/12 plans valid,
0 over budget, 0 violations, 100.0% (108/108) valid tool calls, p90 latency `3.38 s`, slowest
`3.59 s`, max tool calls `10/12`.

## Contracts

- `docs/contract/save-plan.md` specifies `POST /api/plans/{planId}/save` (PA#2 + PA#3 re-validation).
- `docs/contract/groups.md` specifies groups, invite links, and personal spending caps (`403 cap-not-self`).
- Contract and unit tests live in `tests/contract/` and `tests/unit/` and run offline with a fake model.

## Secrets, model, and cost per plan

- Copy `.env.example` to `.env`; never commit it. Keys stay strictly in server code (`lib/llm.ts`),
  never in `NEXT_PUBLIC_*` or browser bundles.
- **Model:** `deepseek-chat` via DeepSeek API (`https://api.deepseek.com/chat/completions`, OpenAI-compatible
  JSON mode), configured via `LLM_MODEL` and `LLM_BASE_URL` (also supports Google AI Studio Gemini models).
- **Spending cap:** prepaid API balance capped at `5 USD` (`LLM_MONTHLY_SPEND_CAP_USD=5`, no auto-recharge).
- **Cost of one plan (measured on `dev-set/`, 12 plans):**
  - Total tokens across 12 plans: `36,331` input tokens + `8,528` output tokens.
  - Average per plan: `3,028` input tokens + `711` output tokens.
  - Conservative pricing (`deepseek-chat` cache-miss rates: `$0.28 / 1M` input, `$0.42 / 1M` output):
    - Input: `3,028 / 1,000,000 × $0.28 = $0.000848`
    - Output: `711 / 1,000,000 × $0.42 = $0.000299`
    - **Total: `~$0.00115 USD` per plan** (~29 VND/plan; entire 12-request dev set costs `~$0.0138 USD`).
- Assistant permissions: `docs/PERMISSIONS.md`. Rules for the assistant: `CLAUDE.md`.
