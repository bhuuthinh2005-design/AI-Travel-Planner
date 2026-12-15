import { requireAuth } from "../../../../../../../lib/auth";
import { handleUpdateMemberCap } from "../../../../../../../lib/groups";

export async function PUT(
  request: Request,
  context: { params: Promise<{ groupId: string; memberId: string }> },
): Promise<Response> {
  const { groupId, memberId } = await context.params;
  const instance = `/api/groups/${groupId}/members/${memberId}/cap`;
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;
  return handleUpdateMemberCap(request, auth.user, groupId, memberId);
}
