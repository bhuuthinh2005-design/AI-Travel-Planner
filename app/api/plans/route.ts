import { requireAuth } from "../../../lib/auth";
import { listVisiblePlansForUser } from "../../../lib/plans-service";

export async function GET(request: Request): Promise<Response> {
  const auth = requireAuth(request, "/api/plans");
  if ("response" in auth) return auth.response;
  return Response.json({ plans: listVisiblePlansForUser(auth.user.id) });
}
