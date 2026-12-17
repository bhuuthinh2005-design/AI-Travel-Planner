import { createHash, randomBytes } from "node:crypto";
import { buildScheduleStage2, proposePlacesStage1 } from "./agent";
import {
  getAppState,
  saveAppState,
  type AgentRunLog,
  type AppPlan,
  type UserAccount,
} from "./app-store";
import { getDefaultDataset, isRealDate, parseTimeMinutes, type Dataset } from "./dataset";
import { getGroupForMember } from "./groups";
import { createGeminiClient, type LlmClient } from "./llm";
import { problem } from "./problem";
import {
  computeScheduleCost,
  validateSchedule,
  validateStopsSchema,
  type PlanBudget,
  type ScheduleValidationContext,
} from "./schedule-validator";
import type { ToolSessionContext } from "./tools";
import { fetchLiveOpenMeteoWeather } from "./weather";

const IDEMPOTENCY_KEY = /^[A-Za-z0-9_-]{8,64}$/;

export function buildBudgetForPlan(plan: AppPlan): PlanBudget | null {
  if (plan.mode === "individual") {
    return { kind: "individual", amount: plan.individualAmountVnd ?? 500_000 };
  }
  if (!plan.groupId) return null;
  const group = getAppState().groups[plan.groupId];
  if (!group) return null;
  return {
    kind: "group",
    total: group.groupTotalVnd,
    members: group.members.map((m) => ({ id: m.userId, cap: m.capVnd })),
  };
}

export function buildSessionContextForPlan(
  plan: AppPlan,
  user: UserAccount,
  useLiveWeather: boolean,
): ToolSessionContext | null {
  const budget = buildBudgetForPlan(plan);
  if (!budget) return null;
  const state = getAppState();
  const memberInterests: Record<string, string[]> = {};
  const visitedPlaceIds: Record<string, string[]> = {};

  if (budget.kind === "individual") {
    memberInterests.me = user.interests;
    visitedPlaceIds.me = user.visitedPlaceIds;
  } else {
    for (const m of budget.members) {
      const acct = state.users[m.id];
      memberInterests[m.id] = acct?.interests ?? [];
      visitedPlaceIds[m.id] = acct?.visitedPlaceIds ?? [];
    }
  }

  const redactedStrings = Object.values(state.users).flatMap((u) => [u.displayName, u.email]);

  return {
    sessionMemberId: budget.kind === "individual" ? "me" : user.id,
    sessionGroupId: plan.groupId,
    memberInterests,
    visitedPlaceIds,
    scheduleContext: {
      asOf: plan.asOf,
      dates: plan.dates,
      hours: plan.hours,
      startingPoint: plan.startingPoint,
      budget,
    },
    useLiveWeather,
    redactedStrings,
  };
}

export function canUserReadPlan(plan: AppPlan, userId: string): boolean {
  if (plan.ownerId === userId) return true;
  // Rule R3 / Criterion 3: Before Save, other members see NOTHING.
  if (plan.status !== "saved") return false;
  if (!plan.groupId) return false;
  const group = getAppState().groups[plan.groupId];
  return Boolean(group && group.members.some((m) => m.userId === userId));
}

export function listVisiblePlansForUser(userId: string): AppPlan[] {
  const state = getAppState();
  return Object.values(state.plans)
    .filter((p) => canUserReadPlan(p, userId))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function handleProposePlan(
  request: Request,
  user: UserAccount,
  deps?: { llm?: LlmClient; dataset?: Dataset; useLiveWeather?: boolean },
): Promise<Response> {
  const instance = "/api/plans/propose";
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const body = (parsed ?? {}) as Record<string, unknown>;
  const mode = body.mode === "individual" ? "individual" : "group";
  const groupId = typeof body.groupId === "string" ? body.groupId : null;
  const dates = Array.isArray(body.dates)
    ? body.dates.filter((d): d is string => isRealDate(d))
    : [];
  const hoursObj = (body.hours ?? {}) as Record<string, unknown>;
  const from = typeof hoursObj.from === "string" ? hoursObj.from : "";
  const to = typeof hoursObj.to === "string" ? hoursObj.to : "";
  const startingPoint = typeof body.startingPoint === "string" ? body.startingPoint : "";
  const asOf = isRealDate(body.asOf) ? body.asOf : new Date().toISOString().slice(0, 10);
  const individualAmountVnd =
    typeof body.individualAmountVnd === "number" &&
    Number.isSafeInteger(body.individualAmountVnd) &&
    body.individualAmountVnd >= 0
      ? body.individualAmountVnd
      : null;

  const dataset = deps?.dataset ?? getDefaultDataset();
  const errors: { field: string; message: string }[] = [];
  if (dates.length === 0) errors.push({ field: "dates", message: "At least one YYYY-MM-DD date." });
  const fromMin = parseTimeMinutes(from);
  const toMin = parseTimeMinutes(to);
  if (fromMin === null || toMin === null || fromMin >= toMin) {
    errors.push({ field: "hours", message: "Valid HH:MM from/to with from < to required." });
  }
  if (!dataset.travel.has(startingPoint)) {
    errors.push({
      field: "startingPoint",
      message: "Must be a valid place id in the shared data.",
    });
  }
  if (mode === "individual" && individualAmountVnd === null) {
    errors.push({ field: "individualAmountVnd", message: "Required whole VND >= 0." });
  }
  if (mode === "group" && !groupId) {
    errors.push({ field: "groupId", message: "Required for group mode." });
  }
  if (errors.length > 0) {
    return problem({
      slug: "invalid-request",
      title: "Invalid trip request",
      status: 400,
      detail: "One or more trip request fields are invalid.",
      instance,
      extensions: { errors },
    });
  }

  let groupTotalVnd: number | null = null;
  if (mode === "group" && groupId) {
    const group = getGroupForMember(groupId, user.id);
    if (!group) {
      return problem({
        slug: "group-not-found",
        title: "Group not found",
        status: 404,
        detail: `No group ${groupId} is visible to you.`,
        instance,
      });
    }
    groupTotalVnd = group.groupTotalVnd;
  }

  const nowIso = new Date().toISOString();
  const planId = `plan-${randomBytes(4).toString("hex")}`;
  const runId = `run-${randomBytes(4).toString("hex")}`;
  const plan: AppPlan = {
    id: planId,
    ownerId: user.id,
    groupId: mode === "group" ? groupId : null,
    mode,
    version: 1,
    status: "awaiting_place_confirmation",
    asOf,
    dates,
    hours: { from, to },
    startingPoint,
    individualAmountVnd,
    groupTotalVnd,
    candidates: [],
    pinnedPlaceIds: [],
    removedPlaceIds: [],
    placesConfirmedAt: null,
    stops: [],
    perPersonCost: {},
    totalVnd: 0,
    limitWarning: null,
    lastRunId: runId,
    savedAt: null,
    sharedWith: [],
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const useLiveWeather = deps?.useLiveWeather ?? process.env.NODE_ENV !== "test";
  const session = buildSessionContextForPlan(plan, user, useLiveWeather);
  if (!session) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: "Unable to build trip session.",
      instance,
    });
  }

  let llm: LlmClient;
  try {
    llm = deps?.llm ?? createGeminiClient();
  } catch (err) {
    return problem({
      slug: "llm-not-configured",
      title: "LLM service is not configured",
      status: 503,
      detail: err instanceof Error ? err.message : "LLM_API_KEY missing on server.",
      instance,
    });
  }

  const stage1 = await proposePlacesStage1({
    requestId: planId,
    session,
    dataset,
    llm,
  });

  plan.candidates = stage1.candidates;
  plan.limitWarning = stage1.limitWarning;
  plan.updatedAt = new Date().toISOString();

  const runLog: AgentRunLog = {
    runId,
    planId,
    createdAt: nowIso,
    model: llm.model,
    prompts: stage1.prompts,
    toolLog: stage1.toolLog,
    repairRounds: 0,
    seconds: stage1.elapsedSeconds,
    limitWarning: stage1.limitWarning,
    violationsBlocked: [],
  };

  const state = getAppState();
  state.plans[planId] = plan;
  state.runLogs[runId] = runLog;
  saveAppState();

  return Response.json({ plan, runLog }, { status: 201 });
}

export async function handleConfirmPlaces(
  request: Request,
  user: UserAccount,
  planId: string,
  deps?: { llm?: LlmClient; dataset?: Dataset; useLiveWeather?: boolean },
): Promise<Response> {
  const instance = `/api/plans/${planId}/confirm-places`;
  const state = getAppState();
  const plan = state.plans[planId];
  if (!plan || !canUserReadPlan(plan, user.id)) {
    return problem({
      slug: "plan-not-found",
      title: "Plan not found",
      status: 404,
      detail: `No plan ${planId} is visible to you.`,
      instance,
    });
  }
  if (plan.ownerId !== user.id) {
    return problem({
      slug: "plan-not-owner",
      title: "Only the plan owner can confirm places",
      status: 403,
      detail: "This plan was created by another member.",
      instance,
    });
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const body = (parsed ?? {}) as Record<string, unknown>;
  const pinnedPlaceIds = Array.isArray(body.pinnedPlaceIds)
    ? body.pinnedPlaceIds.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];
  const removedPlaceIds = Array.isArray(body.removedPlaceIds)
    ? body.removedPlaceIds.filter((x): x is string => typeof x === "string" && x.length > 0)
    : [];

  const dataset = deps?.dataset ?? getDefaultDataset();
  const useLiveWeather = deps?.useLiveWeather ?? process.env.NODE_ENV !== "test";
  const session = buildSessionContextForPlan(plan, user, useLiveWeather);
  if (!session) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: "Group no longer exists.",
      instance,
    });
  }

  let llm: LlmClient;
  try {
    llm = deps?.llm ?? createGeminiClient();
  } catch (err) {
    return problem({
      slug: "llm-not-configured",
      title: "LLM service is not configured",
      status: 503,
      detail: err instanceof Error ? err.message : "LLM_API_KEY missing on server.",
      instance,
    });
  }

  const priorRun = plan.lastRunId ? state.runLogs[plan.lastRunId] : undefined;
  const stage2 = await buildScheduleStage2({
    requestId: plan.id,
    session,
    dataset,
    llm,
    candidates: plan.candidates,
    pinnedPlaceIds,
    removedPlaceIds,
    existingToolLog: priorRun?.toolLog ?? [],
    existingPrompts: priorRun?.prompts ?? [],
  });

  const runId = `run-${randomBytes(4).toString("hex")}`;
  const nowIso = new Date().toISOString();
  plan.pinnedPlaceIds = pinnedPlaceIds;
  plan.removedPlaceIds = removedPlaceIds;
  plan.placesConfirmedAt = nowIso;
  plan.stops = stage2.stops;
  plan.perPersonCost = stage2.perPersonCost;
  plan.totalVnd = stage2.totalVnd;
  plan.limitWarning = stage2.limitWarning;
  plan.status = "draft"; // Still a draft — NEVER shared before explicit Save!
  plan.version += 1;
  plan.lastRunId = runId;
  plan.updatedAt = nowIso;

  const runLog: AgentRunLog = {
    runId,
    planId: plan.id,
    createdAt: nowIso,
    model: llm.model,
    prompts: stage2.prompts,
    toolLog: stage2.toolLog,
    repairRounds: stage2.repairRounds,
    seconds: stage2.elapsedSeconds,
    limitWarning: stage2.limitWarning,
    violationsBlocked: stage2.violations,
  };
  state.runLogs[runId] = runLog;
  saveAppState();

  return Response.json({ plan, violations: stage2.violations, runLog }, { status: 200 });
}

export async function handleEditPlanDraft(
  request: Request,
  user: UserAccount,
  planId: string,
  deps?: { dataset?: Dataset; useLiveWeather?: boolean },
): Promise<Response> {
  const instance = `/api/plans/${planId}`;
  const state = getAppState();
  const plan = state.plans[planId];
  if (!plan || !canUserReadPlan(plan, user.id)) {
    return problem({
      slug: "plan-not-found",
      title: "Plan not found",
      status: 404,
      detail: `No plan ${planId} is visible to you.`,
      instance,
    });
  }
  if (plan.ownerId !== user.id) {
    return problem({
      slug: "plan-not-owner",
      title: "Only the plan owner can edit this draft",
      status: 403,
      detail: "This plan was created by another member.",
      instance,
    });
  }
  if (!plan.placesConfirmedAt) {
    return problem({
      slug: "places-not-confirmed",
      title: "Places must be confirmed before editing a schedule",
      status: 422,
      detail: "Complete Confirmation 1 (confirm-places) first.",
      instance,
    });
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const rawStops = (parsed as { stops?: unknown } | undefined)?.stops;
  const budget = buildBudgetForPlan(plan);
  if (!budget) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: "Plan group not found.",
      instance,
    });
  }

  const memberSet = new Set(
    budget.kind === "individual" ? ["me"] : budget.members.map((m) => m.id),
  );
  const schemaCheck = validateStopsSchema(rawStops, memberSet);
  if (!schemaCheck.valid) {
    return problem({
      slug: "invalid-request",
      title: "Invalid stops schema",
      status: 400,
      detail: "The stops list failed schema validation.",
      instance,
      extensions: { violations: schemaCheck.violations },
    });
  }

  const dataset = deps?.dataset ?? getDefaultDataset();
  const weatherOverride =
    (deps?.useLiveWeather ?? process.env.NODE_ENV !== "test")
      ? await fetchLiveOpenMeteoWeather()
      : undefined;

  const ctx: ScheduleValidationContext = {
    asOf: plan.asOf,
    dates: plan.dates,
    hours: plan.hours,
    startingPoint: plan.startingPoint,
    budget,
    weatherOverride,
  };
  const cost = computeScheduleCost(schemaCheck.stops, budget, dataset);
  const { violations } = validateSchedule(schemaCheck.stops, ctx, dataset);

  plan.stops = schemaCheck.stops;
  plan.perPersonCost = cost.perPersonCost;
  plan.totalVnd = cost.totalVnd;
  plan.status = "draft"; // Edited plan must be re-validated and saved again
  plan.version += 1;
  plan.updatedAt = new Date().toISOString();
  saveAppState();

  return Response.json({ plan, violations }, { status: 200 });
}

export async function handleSaveAppPlan(
  request: Request,
  user: UserAccount,
  planId: string,
  deps?: { dataset?: Dataset; useLiveWeather?: boolean },
): Promise<Response> {
  const instance = `/api/plans/${planId}/save`;
  const state = getAppState();
  const plan = state.plans[planId];

  // Visibility: unsaved drafts of other users look like 404; plans of outside groups look like 404
  const group = plan?.groupId ? state.groups[plan.groupId] : null;
  const callerInGroup = group ? group.members.some((m) => m.userId === user.id) : false;
  if (!plan || (plan.ownerId !== user.id && !(plan.status === "saved" && callerInGroup))) {
    return problem({
      slug: "plan-not-found",
      title: "Plan not found",
      status: 404,
      detail: `No plan ${planId} is visible to you.`,
      instance,
    });
  }

  // Ownership: only the plan owner can save
  if (plan.ownerId !== user.id) {
    return problem({
      slug: "plan-not-owner",
      title: "Only the plan owner can save",
      status: 403,
      detail: "This plan was created by another member of your group.",
      instance,
    });
  }

  // Human gate H1: cannot save before Confirmation 1 (confirm-places)
  if (!plan.placesConfirmedAt) {
    return problem({
      slug: "places-not-confirmed",
      title: "Places must be confirmed before saving a schedule",
      status: 422,
      detail: "Confirm proposed places (Step 1) before saving.",
      instance,
    });
  }

  // Request shape (Idempotency-Key + reviewedVersion + optional edited stops)
  const key = request.headers.get("idempotency-key");
  if (!key) {
    return problem({
      slug: "idempotency-key-missing",
      title: "Idempotency-Key header is required",
      status: 400,
      detail: "Send a unique Idempotency-Key header (8-64 characters: letters, digits, _ or -).",
      instance,
    });
  }

  const rawBody = await request.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    parsed = undefined;
  }
  const reviewedVersion = (parsed as { reviewedVersion?: unknown } | undefined)?.reviewedVersion;
  const bodyStops = (parsed as { stops?: unknown } | undefined)?.stops;
  const errors: { field: string; message: string }[] = [];
  if (!IDEMPOTENCY_KEY.test(key)) {
    errors.push({
      field: "Idempotency-Key",
      message: "Must be 8-64 characters: letters, digits, _ or -.",
    });
  }
  if (!Number.isInteger(reviewedVersion) || (reviewedVersion as number) < 1) {
    errors.push({ field: "reviewedVersion", message: "Required positive integer." });
  }
  if (errors.length > 0) {
    return problem({
      slug: "invalid-request",
      title: "Invalid request",
      status: 400,
      detail: "The request header or body failed validation.",
      instance,
      extensions: { errors },
    });
  }

  // Idempotency replay
  const bodyHash = createHash("sha256")
    .update(JSON.stringify({ reviewedVersion, stops: bodyStops ?? null }))
    .digest("hex");
  const recordKey = `${user.id}:${planId}:${key}`;
  const previous = state.idempotency[recordKey];
  if (previous) {
    if (previous.bodyHash !== bodyHash) {
      return problem({
        slug: "idempotency-key-reuse",
        title: "Idempotency-Key was already used with a different body",
        status: 422,
        detail: "Use a new Idempotency-Key for a different request.",
        instance,
      });
    }
    return Response.json(previous.body, {
      status: previous.status,
      headers: { "Idempotent-Replayed": "true" },
    });
  }

  // Version check
  if (reviewedVersion !== plan.version) {
    return problem({
      slug: "plan-version-conflict",
      title: "The plan changed after you reviewed it",
      status: 409,
      detail: `You reviewed version ${reviewedVersion}; the current version is ${plan.version}.`,
      instance,
      extensions: { currentVersion: plan.version },
    });
  }

  const budget = buildBudgetForPlan(plan);
  if (!budget) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: "Plan group no longer exists.",
      instance,
    });
  }

  // Backend validator gate ALWAYS runs one last time on Save (Rule V1-V5, H2, H3)
  const stopsToValidate = bodyStops !== undefined ? bodyStops : plan.stops;
  const dataset = deps?.dataset ?? getDefaultDataset();
  const weatherOverride =
    (deps?.useLiveWeather ?? process.env.NODE_ENV !== "test")
      ? await fetchLiveOpenMeteoWeather()
      : undefined;

  const ctx: ScheduleValidationContext = {
    asOf: plan.asOf,
    dates: plan.dates,
    hours: plan.hours,
    startingPoint: plan.startingPoint,
    budget,
    weatherOverride,
  };

  if (plan.status !== "saved" || bodyStops !== undefined) {
    const { violations, cost } = validateSchedule(stopsToValidate, ctx, dataset);
    if (violations.length > 0 || !cost) {
      return problem({
        slug: "plan-validation-failed",
        title: "The plan breaks a validator rule",
        status: 422,
        detail: `${violations.length} violation(s). Nothing was saved or shared.`,
        instance,
        extensions: { violations },
      });
    }
    if (bodyStops !== undefined) {
      plan.stops = stopsToValidate as AppPlan["stops"];
    }
    plan.perPersonCost = cost.perPersonCost;
    plan.totalVnd = cost.totalVnd;
    plan.status = "saved";
    plan.savedAt = plan.savedAt ?? new Date().toISOString();
    plan.sharedWith = group ? group.members.map((m) => m.userId) : [user.id];
    plan.updatedAt = new Date().toISOString();
  }

  const responseBody = {
    planId: plan.id,
    status: plan.status,
    version: plan.version,
    savedAt: plan.savedAt,
    sharedWith: plan.sharedWith,
    perPersonCost: plan.perPersonCost,
    totalVnd: plan.totalVnd,
  };
  state.idempotency[recordKey] = { bodyHash, status: 200, body: responseBody };
  saveAppState();

  return Response.json(responseBody, { status: 200 });
}
