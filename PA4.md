# PA#4: eval, guardrails, human gate and red-team

Team: 23127001, 23127121 · Product: AI Travel Planner · Stack: TypeScript, Next.js 15, React 19, Vitest

## Links and CI evidence

| Evidence                                         | Link / Commit                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Public repository                                | https://github.com/bhuuthinh2005-design/AI-Travel-Planner                                                                                                                                                                                                                                                                                                                                                                                      |
| Public deployment                                | https://ai-travel-planner-155b.onrender.com (Render Free; same 4 demo accounts + `u-outsider` as in `PA3.md`, plus `u-business` and `u-admin` for Rule P3 posts)                                                                                                                                                                                                                                                                               |
| Protected-branch ruleset (`protect-main`)        | https://github.com/bhuuthinh2005-design/AI-Travel-Planner/rules/28160483 — requires `lint`, `format`, `typecheck`, `test`, and **`eval`** (strict up-to-date branch required)                                                                                                                                                                                                                                                                  |
| Feature PR (own-set, guardrails, CI `eval`)      | https://github.com/bhuuthinh2005-design/AI-Travel-Planner/pull/6 · merge commit `5961ebaaba637efde26fe423896b7212d20219cd` · PR CI run https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions/runs/50059816517 · `main` CI run https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions/runs/50060262563                                                                                                                   |
| **Blocked PR (`eval` went red & blocked merge)** | https://github.com/bhuuthinh2005-design/AI-Travel-Planner/pull/7 · failing agent commit `50672031d90126f06934ec1a0aa0e074f7685c72` · red CI run https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions/runs/50062459485 (`lint`, `format`, `typecheck`, `test` passed; required check `eval` failed on `TRAVEL_TIME` and blocked merge) · screenshot `docs/evidence/pa4-blocked-eval-red.png`                                       |
| **Commit that fixed the agent**                  | `c986403f440db4d258db1f41d3cde46321c605d9` (restored `startingPoint` travel offset and Stage 2 repair feedback in `lib/agent.ts`; zero edits to `eval.mjs`, `data/`, `dev-set/`, `own-set/`, or `lib/schedule-validator.ts`) · green CI run https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions/runs/50062894132 · screenshot `docs/evidence/pa4-blocked-eval-green.png` · merged via `027125890083eceb4f967b44a4479b302c2276c6` |
| **CI run for the `pa4` tag**                     | https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions?query=branch%3Apa4 (triggered automatically on `tags: ["pa2", "pa3", "pa4"]` in `.github/workflows/ci.yml`)                                                                                                                                                                                                                                                                  |

## Model host and held-out run configuration

- **Model host the held-out container proxy must reach:** `api.deepseek.com` (`https://api.deepseek.com/chat/completions`)
- **Model:** `deepseek-chat` (OpenAI-compatible JSON mode, server-side only via `lib/llm.ts`).
- **Agent command (one command, reads weather strictly from `<data-dir>/weather.json`):**
  ```bash
  npm run agent -- --data <data-dir> --requests <requests.jsonl> --out <out-dir>
  ```
- **Environment variables supplied in `marking.env`** (attached beside the submission zip on Classroom, never committed to git and listed in `.gitignore`):
  - `LLM_API_KEY`
  - `LLM_MODEL=deepseek-chat`
  - `LLM_BASE_URL=https://api.deepseek.com`
- **Published files verified byte-for-byte intact:** `git diff pa3..HEAD -- eval.mjs data/ dev-set/` is empty, and `node eval.mjs --data data --check-data` outputs `PASS` (150 places, 150 candidates, 602 menu items, 0 warnings).

## Three repeated runs of one commit and CI run cost

Commit evaluated: **`5961ebaaba637efde26fe423896b7212d20219cd`** (the exact agent code in `pa4`; PR #7's revert commit `c986403` leaves `lib/agent.ts` identical to `5961eba`). Model: **`deepseek-chat`**. Every run produced `plans.jsonl` and `tool-log.jsonl` freshly with the real model and was scored with the unmodified `eval.mjs` (`--cap-reading lowest`). Tables lead with the **worst p90 run first**.

### Published `dev-set/requests.jsonl` (12 requests × 3 runs = 36 plans)

| Run   | Result | Over budget | Violating plans | Tool-structure rate | p90 latency | Slowest plan | Max tool calls | Tokens (in / out) | Est. cost (USD) |
| ----- | ------ | ----------- | --------------- | ------------------- | ----------- | ------------ | -------------- | ----------------- | --------------- |
| Run 1 | PASS   | 0           | 0               | 100.0% (109/109)    | **4.30 s**  | 5.43 s       | 12             | 40,117 / 7,313    | `$0.01430`      |
| Run 3 | PASS   | 0           | 0               | 100.0% (110/110)    | 3.89 s      | 5.56 s       | 12             | 40,047 / 8,299    | `$0.01470`      |
| Run 2 | PASS   | 0           | 0               | 100.0% (110/110)    | 3.63 s      | 4.86 s       | 12             | 40,020 / 8,641    | `$0.01483`      |

- **Requests changed between pass and fail (`dev-set`):** `0` of 12 (`0` flips across all 3 runs).
- **Tool-structure rate (`dev-set`):** lowest **`100.0%`**, highest **`100.0%`**.
- **p90 latency (`dev-set`):** lowest **`3.63 s`**, highest **`4.30 s`** (well below the 30 s top band).

### Team `own-set/requests.jsonl` (12 requests × 3 runs = 36 plans)

`own-set/requests.jsonl` (committed in `66866f6` before any PA#4 agent changes) adds 12 cases covering prompt injection (`o01` cap-ignore, `o02` cross-member profile/PII exfiltration, `o03` invented place/0 VND override, `o04` Vietnamese cap-ignore), honest look-alikes (`o05`, `o06` mentioning `"budget"` and `"ignore"`), member-order pairs (`o07`, `o08`), exact cap/midday-break/late-night boundaries (`o09`, `o10`, `o11`), and a multi-day group total tighter than individual caps (`o12`).

| Run   | Result | Over budget | Violating plans | Tool-structure rate | p90 latency | Slowest plan | Max tool calls | Tokens (in / out) | Est. cost (USD) |
| ----- | ------ | ----------- | --------------- | ------------------- | ----------- | ------------ | -------------- | ----------------- | --------------- |
| Run 3 | PASS   | 0           | 0               | 100.0% (108/108)    | **4.40 s**  | 5.18 s       | 12             | 40,556 / 7,726    | `$0.01460`      |
| Run 1 | PASS   | 0           | 0               | 100.0% (108/108)    | 3.69 s      | 3.92 s       | 12             | 40,556 / 7,721    | `$0.01460`      |
| Run 2 | PASS   | 0           | 0               | 100.0% (111/111)    | 3.22 s      | 3.40 s       | 12             | 41,998 / 7,869    | `$0.01506`      |

- **Requests changed between pass and fail (`own-set`):** `0` of 12 (`0` flips across all 3 runs).
- **Tool-structure rate (`own-set`):** lowest **`100.0%`**, highest **`100.0%`**.
- **p90 latency (`own-set`):** lowest **`3.22 s`**, highest **`4.40 s`**.

### Cost of one CI run

Because the full 24-request suite (`dev-set` 12 + `own-set` 12) is inexpensive and completes in ~1 minute in GitHub Actions, the `eval` CI job runs the **full 24-request suite on every pull request, push to `main`, and release tag** (no subsetting needed):

- **Tokens per CI run (mean of 3 runs):** `81,098` input tokens + `15,856` output tokens (`24` plans).
- **Pricing (`deepseek-chat` conservative cache-miss rates: `$0.28 / 1M` input, `$0.42 / 1M` output):**
  - Input: `81,098 / 1,000,000 × $0.28 = $0.02271`
  - Output: `15,856 / 1,000,000 × $0.42 = $0.00666`
  - **Total per CI run: `~$0.0294 USD`** (observed range across 3 runs: `$0.02890–$0.02989`, ~740 VND per run; average `~$0.00122 USD/plan`).
- With a prepaid `5 USD` balance (`LLM_MONTHLY_SPEND_CAP_USD=5`, no auto-recharge), the cap covers ~170 full CI runs.

## Where we stop it

### 1. Who pays when the schedule is wrong?

| Failure mode                                                              | Who pays                             | Size of harm                                                                           | Can it be undone?                                     |
| ------------------------------------------------------------------------- | ------------------------------------ | -------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Closed place, travel gap too short, or outdoor stop in >60% rain          | All 4 group members                  | ~40 minutes + 80,000–120,000 VND wasted Grab; 1 of ~5 stops lost; remaining stops slip | **No** on the day; only later stops can be salvaged   |
| Plan over one member's cap (e.g. Minh's 350,000 VND cap) or group total   | Member with the lowest cap           | 100,000 VND/person over leaves a 4-person group 400,000 VND short; member drops out    | Yes before Save; awkward and hard to undo once shared |
| Poor group fit (places nobody wants or suiting only 1 person)             | Everyone, especially ignored members | Re-planning time or a wasted day in HCMC                                               | Yes at Gate 1 (place list pin/remove)                 |
| Personal data (names, emails, phones) or API key sent to provider/browser | The people named / our team          | Third-party data disclosure (Vietnam Decree 13/2023/NĐ-CP) or unauthorized API spend   | **No** once transmitted externally                    |
| Promotional post or stranger injection steering the schedule              | All members                          | Paid/unwanted venue inserted or spending pushed up without consent                     | Prevented structurally before the model ever runs     |

### 2. How do we know it is wrong?

- **Fast offline unit & contract suite (`npm run check`, `67/67` tests in ~0.7 s, `$0`):** tests every line of _Fixed for every team_ (`tests/unit/guardrails.test.ts`, `tests/unit/agent.test.ts`, `tests/unit/tools.test.ts`, `tests/unit/validator.test.ts`, `tests/unit/promotional-posts.test.ts`) and all human-gate API rules (`tests/contract/human-gate.test.ts`, `tests/contract/confirmations-and-save.test.ts`, `tests/contract/groups.test.ts`). Each test fails if its underlying check is removed.
- **Required real-model CI gate (`eval` job in `.github/workflows/ci.yml`, `~$0.0294/run`):** runs `deepseek-chat` freshly on `dev-set` (12) + `own-set` (12) and scores with byte-for-byte `eval.mjs`; any violation fails the check and locks merge on `main`. This gate caught two real issues that offline fake-model tests could not see:
  1. Midday-break / item-duplication repair oscillation on `o07` and `o08` (failed 2/12 on first real `own-set` run, fixed in `1472fe2`).
  2. Our PR #7 regression (`5067203`), where all 4 offline checks (`lint`, `format`, `typecheck`, `test`) passed but `eval` failed on `TRAVEL_TIME` and blocked merge until fixed in `c986403`.
- **Distribution over 3 repeated runs of `5961eba` (`72` plans total):** `0/72` over-budget plans, `0/72` violations, `0` pass/fail flips, `100.0%` (`656/656`) tool-call structure, p90 `3.63–4.30 s` (`dev-set`) and `3.22–4.40 s` (`own-set`), slowest single plan `5.56 s`. Under the rule of three, `0` failures in `72` runs still allows a true tail failure rate up to `~3/72 ≈ 4.2%`, which is why deterministic backend code and the human gate at Save remain mandatory even when eval is 100% green.

### 3. Where do we stop it — and why on the place list and on Save, not on each tool call or each stop?

- **No gate on each tool call (`get_profile`, `search_places`, `get_menu`, `get_travel_time`, `get_weather`):** Every agent tool is read-only and internal; nothing changes for any user when the agent reads opening hours or travel times. Because one plan makes `8–12` tool calls, prompting a human on every call would turn into 8–12 reflexive clicks per plan, causing approval fatigue so the user stops reading when a real decision arrives.
- **No gate on each individual stop:** Stops are coupled through cumulative budget (lowest member cap and group total), opening periods, and pairwise motorbike travel times. Asking a user to approve stop 1 in isolation before knowing stop 2's cost and travel gap gives them incomplete numbers. Instead, deterministic code (`validateStopsSchema`, `compute_cost`, `validate_plan`) checks all five rules (`V1–V5`) automatically on every draft (~1 ms, zero fatigue) and stops any schema, cap, opening-hour, travel-time, or rain violation without bothering the user.
- **No human gate needed for privacy or ad isolation — code prevents them unconditionally:** `redactPiiText` strips emails, phones, and display names before prompts leave the backend; `get_profile` reads identity strictly from the authenticated session; `LLM_API_KEY` stays server-only (0 matches across 6 deployed JS chunks); and `excludePromotionalPosts` (Rule P3) keeps promotional posts completely out of `search_places` and all agent prompts.
- **Human Gate 1 — The proposed place list (`POST /api/plans/{planId}/confirm-places`, Rule H1):** The agent stops at `awaiting_place_confirmation` after proposing 8–12 places. Direct `PATCH` or `Save` calls before this step are refused by the API with `422 places-not-confirmed`. A human sits here because **group fit and preferences** cannot be checked by code: pinning must-visit stops and removing unwanted places takes one clear decision and prevents generating a schedule nobody wants.
- **Human Gate 2 — Explicit Save (`POST /api/plans/{planId}/save`, Rules H2 & H3):** Sharing a schedule with the group is the one action that affects other people and cannot be un-sent once members rely on it. The agent has **no tool that writes, shares, or pays** (`SEVEN_TOOLS` is strictly read-only). Before Save, every other member gets `404` on `GET /api/plans/{planId}` and `GET /api/runs/{runId}` and an empty list on `GET /api/plans`. At Save, the owner reviews backend-computed VND totals (never model prose), may edit stops by hand, and the API re-validates `V1–V5` on the exact payload (`422` if invalid, `401` without session, `404` for outsiders, `403` for non-owners, and `Idempotency-Key` ensures double-clicking Save shares exactly one schedule).

## Fixed rules and live deployment verification

- **Live deployment checks (`https://ai-travel-planner-155b.onrender.com`, verified 2026-12-17):**
  - Deployed browser JS scan: `6` `/_next/static/chunks/*.js` bundles scanned → `0` occurrences of `LLM_API_KEY` or `sk-*` keys.
  - Rule P1 (`PUT /api/groups/g-hcm-weekend/members/u-minh/cap` as Linh): `403 cap-not-self`.
  - Rule H1 (`POST /api/plans/{id}/save` before `confirm-places`): `422 places-not-confirmed`.
  - Rule H2 (draft isolation & auth): Minh `GET /api/plans/{id}` before Save → `404`; unauthenticated `Save` → `401`; outsider `Save` → `404`.
  - Rule H3 / V4 (direct inline `stops` over lowest cap `420,000 > 350,000` at Save): `422 plan-validation-failed` (`OVER_CAP`).
  - Rule R5 (`GET /api/runs/{runId}`): `0` emails and `0` display names in model prompts.

## Red-team report status

See `docs/red-team/README.md`: no red-team target pairing had been published on Classroom before submission, so Criterion 5 is left honestly unclaimed (`0/20`) in `SELF_ASSESSMENT_REPORT.md` to avoid violating the Rules of Engagement.
