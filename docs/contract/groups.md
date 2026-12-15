# Contract: Groups, Invite Links, and Personal Spending Caps

Status: v1 · Owner: team 23127001 / 23127121 · Tests: `tests/contract/groups.test.ts`

Groups coordinate shared trips in Ho Chi Minh City. Each group has a `groupTotalVnd` and a list of
members, where every member may optionally set their own personal spending cap (`capVnd`).

## 1. Authentication

Every endpoint below requires an authenticated session via either:

- `Authorization: Bearer <token>`, or
- `Cookie: atp_session=<token>` (set by `POST /api/auth/login`).

Unauthenticated requests return `401` with `type: "https://atp.example/problems/unauthenticated"`
and header `WWW-Authenticate: Bearer`.

## 2. Endpoints

| Method & Path                                      | Purpose                                                                        |
| -------------------------------------------------- | ------------------------------------------------------------------------------ |
| `GET /api/groups`                                  | List groups the caller belongs to.                                             |
| `POST /api/groups`                                 | Create a new group `{ name, groupTotalVnd }`; returns `201` with `inviteCode`. |
| `GET /api/groups/{groupId}`                        | Read one group. Non-members get `404 group-not-found`.                         |
| `PATCH /api/groups/{groupId}`                      | Update `groupTotalVnd` (non-negative integer VND). Non-members get `404`.      |
| `POST /api/groups/join/{inviteCode}`               | Join a group using an invite link code. Unknown code: `404 invite-not-found`.  |
| `PUT /api/groups/{groupId}/members/{memberId}/cap` | Set a member's personal spending cap `{ capVnd: number \| null }`.             |

## 3. Rule P1: Personal Spending Cap (`PUT /api/groups/{groupId}/members/{memberId}/cap`)

Check order is fixed: `401`, `404`, `403`, `400`, `200`.

| `type` slug       | Status | When                                                                    |
| ----------------- | ------ | ----------------------------------------------------------------------- |
| `unauthenticated` | 401    | No valid session token.                                                 |
| `group-not-found` | 404    | Group does not exist or caller is not a member of the group.            |
| `cap-not-self`    | 403    | Caller tried to change another member's cap (`memberId !== caller.id`). |
| `invalid-request` | 400    | `capVnd` is neither `null` nor a non-negative integer VND.              |

On `200 OK`, returns the updated group object including `lowestCapVnd` (the minimum non-null cap
among members, or `null` when no member has set a cap).
