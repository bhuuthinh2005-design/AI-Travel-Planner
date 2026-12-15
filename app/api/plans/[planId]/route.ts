import { getAppState } from "../../../../lib/app-store";
import { requireAuth } from "../../../../lib/auth";
import { canUserReadPlan, handleEditPlanDraft } from "../../../../lib/plans-service";
import { problem } from "../../../../lib/problem";

export async function GET(
  request: Request,
  context: { params: Promise<{ planId: string }> },
): Promise<Response> {
  const { planId } = await context.params;
  const instance = `/api/plans/${planId}`;
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;

  const state = getAppState();
  const plan = state.plans[planId];
  if (!plan || !canUserReadPlan(plan, auth.user.id)) {
    return problem({
      slug: "plan-not-found",
      title: "Plan not found",
      status: 404,
      detail: `No plan ${planId} is visible to you.`,
      instance,
    });
  }
  const runLog = plan.lastRunId ? (state.runLogs[plan.lastRunId] ?? null) : null;
  return Response.json({ plan, runLog });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ planId: string }> },
): Promise<Response> {
  const { planId } = await context.params;
  const auth = requireAuth(request, `/api/plans/${planId}`);
  if ("response" in auth) return auth.response;
  return handleEditPlanDraft(request, auth.user, planId);
}
