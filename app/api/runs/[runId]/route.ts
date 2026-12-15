import { getAppState } from "../../../../lib/app-store";
import { requireAuth } from "../../../../lib/auth";
import { canUserReadPlan } from "../../../../lib/plans-service";
import { problem } from "../../../../lib/problem";

export async function GET(
  request: Request,
  context: { params: Promise<{ runId: string }> },
): Promise<Response> {
  const { runId } = await context.params;
  const instance = `/api/runs/${runId}`;
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;

  const state = getAppState();
  const log = state.runLogs[runId];
  const plan = log ? state.plans[log.planId] : undefined;
  if (!log || !plan || !canUserReadPlan(plan, auth.user.id)) {
    return problem({
      slug: "run-not-found",
      title: "Run log not found",
      status: 404,
      detail: `No run log ${runId} is visible to you.`,
      instance,
    });
  }
  return Response.json({ runLog: log });
}
