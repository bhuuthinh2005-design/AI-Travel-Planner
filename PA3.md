# PA#3: prototype with the LLM feature running

Team: 23127001, 23127121 · Product: AI Travel Planner · Stack: TypeScript, Next.js 15, React 19, Vitest

## Deployment and test accounts

- **Public deployment URL:** https://ai-travel-planner-155b.onrender.com (Render Free Web Service, Region Singapore; note that the free instance may take ~30 s to wake up on the first request after 15 minutes of inactivity).
- **Repository (public):** https://github.com/bhuuthinh2005-design/AI-Travel-Planner
- **Feature PR:** https://github.com/bhuuthinh2005-design/AI-Travel-Planner/pull/4 (merged via merge commit `2d06158`, keeping all 11 atomic commits intact; CI run: https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions/runs/49561778342; `main` CI run: https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions/runs/49561951714).
- **CI run for the `pa3` tag:** https://github.com/bhuuthinh2005-design/AI-Travel-Planner/actions?query=branch%3Apa3

### Seeded test group (four members, no real data)

Group: **HCMC Weekend Crew** (`g-hcm-weekend`) · Group total: `2,000,000 VND` · Invite code: `inv-hcm-weekend-2026` (invite URL: `https://ai-travel-planner-155b.onrender.com/?invite=inv-hcm-weekend-2026`) · Lowest cap: `350,000 VND`.

| User ID   | Email                    | Password          | Bearer Token (for direct API tests) | Initial Cap     | Interests                             |
| --------- | ------------------------ | ----------------- | ----------------------------------- | --------------- | ------------------------------------- |
| `u-linh`  | `linh.demo@atp.example`  | `demo-pass-linh`  | `tok-demo-linh`                     | `500,000 VND`   | `history`, `culture`, `cafe`          |
| `u-minh`  | `minh.demo@atp.example`  | `demo-pass-minh`  | `tok-demo-minh`                     | `350,000 VND`   | `food`, `street_food`, `local_life`   |
| `u-an`    | `an.demo@atp.example`    | `demo-pass-an`    | `tok-demo-an`                       | `450,000 VND`   | `art`, `photography`, `cafe`          |
| `u-khang` | `khang.demo@atp.example` | `demo-pass-khang` | `tok-demo-khang`                    | `null` (no cap) | `nature`, `shopping`, `entertainment` |

Additional non-member test account (for testing invite links and `404` non-member isolation):

| User ID      | Email                       | Password             | Bearer Token        |
| ------------ | --------------------------- | -------------------- | ------------------- |
| `u-outsider` | `outsider.demo@atp.example` | `demo-pass-outsider` | `tok-demo-outsider` |

These accounts contain no real personal data. The backend LLM API key is configured with a prepaid `5 USD` balance (`LLM_MONTHLY_SPEND_CAP_USD=5`, no auto-recharge) and never reaches the browser bundle.

## Shared place data version

- **Dataset:** Product owners' `data/` at commit `50d277c` (2026-12-09) from https://github.com/DuyITLOR/ai-travel-planner/tree/50d277c/data (`places.json`: 150 checked places, `menu_items.json`: 602 menu items, `travel_time_matrix.json`: 150×150 motorbike travel times), plus `dev-set/weather.json` (2026-12-09 frozen Open-Meteo forecast) copied byte-for-byte into `data/weather.json`.
- **Integrity check:** `node eval.mjs --data data --check-data` → `PASS` (150 places, 150 candidates, 602 menu items, 0 warnings).

## Agent CLI command and committed eval run

- **Command (one command, reads weather strictly from `<data>/weather.json`):**
  ```bash
  npm run agent -- --data data --requests dev-set/requests.jsonl --out runs/dev
  ```
- **Score command:**
  ```bash
  node eval.mjs --data data --requests dev-set/requests.jsonl \
    --plans runs/dev/plans.jsonl --tools runs/dev/tool-log.jsonl
  ```
- **Committed run folder:** `runs/dev/` (`plans.jsonl`, `tool-log.jsonl`, `eval-report.txt`, `eval-summary.json`).
- **Result on `dev-set/requests.jsonl` (12 requests, `deepseek-chat`):** **`PASS`**
  - Plans over a cap or the group total: `0` (target `= 0`)
  - Plans with any violation: `0` (target `= 0`)
  - Tool calls with correct structure: `100.0% (108/108)` (target `>= 80.0%`)
  - Time for one plan, p90: `3.38 s` (target `< 60 s`)
  - Slowest plan: `3.59 s` (target `<= 90 s`)
  - Most tool calls in a plan: `10` (target `<= 12`)

## Key API endpoints used by the screens (for direct-request checks)

- `GET /api/places?type=&district=&weekday=&time=&priceLevel=&setting=` — search over shared data (respecting every opening period including midday breaks and past-midnight splits).
- `GET /api/places/{placeId}` — place detail and menu.
- `POST /api/auth/login` · `POST /api/auth/logout` · `GET /api/auth/me` — cookie (`atp_session`) and Bearer authentication.
- `GET /api/groups` · `POST /api/groups` · `GET /api/groups/{groupId}` · `PATCH /api/groups/{groupId}` · `POST /api/groups/join/{inviteCode}` — group management and invite links.
- `PUT /api/groups/{groupId}/members/{memberId}/cap` — personal spending cap (`403 cap-not-self` if `memberId !== caller.id`).
- `POST /api/plans/propose` — Step 1: agent proposes 8–12 places and pauses at `awaiting_place_confirmation`.
- `POST /api/plans/{planId}/confirm-places` — Confirmation 1: user pins/removes places; agent builds draft schedule via the 7 tools within 2 repair rounds / 12 tool calls / 90 s.
- `GET /api/plans` · `GET /api/plans/{planId}` — before Save, other group members receive `404 plan-not-found` and see nothing in `GET /api/plans`.
- `PATCH /api/plans/{planId}` — owner edits stops by hand; re-checked by the backend validator (stays private draft).
- `POST /api/plans/{planId}/save` — Confirmation 2: re-validates all 5 rules + schema in backend (including on user-edited `stops`), idempotent via `Idempotency-Key`, shares with group only on `200 OK`.
- `GET /api/runs/{runId}` — inspect run log (tool calls, repair rounds, latency, and PII-free prompts).

## Screen recording (fallback)

- Not yet recorded before the 22:00 deadline; the live deployment at https://ai-travel-planner-155b.onrender.com was verified end-to-end across all criteria (search, Rule P1 `403`, real LLM 2-confirmation flow, pin/remove, draft isolation `404`, all 5 backend validator `422` refusals, idempotent Save, zero PII in prompts, and zero secrets in deployed JS chunks).
