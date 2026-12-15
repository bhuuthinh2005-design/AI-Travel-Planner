import { getAppState } from "../../../../../lib/app-store";
import { getAuthenticatedUser } from "../../../../../lib/auth";
import { handleSaveAppPlan } from "../../../../../lib/plans-service";
import { handleSavePlan } from "../../../../../lib/save-plan";
import { getStore } from "../../../../../lib/store";

export async function POST(
  request: Request,
  context: { params: Promise<{ planId: string }> },
): Promise<Response> {
  const { planId } = await context.params;

  // Preserve PA#2 seed plans & contract tests untouched; route PA#3 app plans to full shared-data Save handler.
  const appState = getAppState();
  const appUser = getAuthenticatedUser(request);
  if (appState.plans[planId] || (appUser && !getStore().plans[planId])) {
    if (!appUser) {
      return handleSavePlan(request, planId);
    }
    return handleSaveAppPlan(request, appUser, planId);
  }

  return handleSavePlan(request, planId);
}
