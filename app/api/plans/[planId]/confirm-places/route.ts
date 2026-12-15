import { requireAuth } from "../../../../../lib/auth";
import { handleConfirmPlaces } from "../../../../../lib/plans-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ planId: string }> },
): Promise<Response> {
  const { planId } = await context.params;
  const auth = requireAuth(request, `/api/plans/${planId}/confirm-places`);
  if ("response" in auth) return auth.response;
  return handleConfirmPlaces(request, auth.user, planId);
}
