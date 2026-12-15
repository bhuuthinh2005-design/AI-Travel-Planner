import { requireAuth, toPublicUser } from "../../../../lib/auth";

export async function GET(request: Request): Promise<Response> {
  const auth = requireAuth(request, "/api/auth/me");
  if ("response" in auth) return auth.response;
  return Response.json({ user: toPublicUser(auth.user) });
}
