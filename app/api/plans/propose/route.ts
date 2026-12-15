import { requireAuth } from "../../../../lib/auth";
import { handleProposePlan } from "../../../../lib/plans-service";

export async function POST(request: Request): Promise<Response> {
  const auth = requireAuth(request, "/api/plans/propose");
  if ("response" in auth) return auth.response;
  return handleProposePlan(request, auth.user);
}
