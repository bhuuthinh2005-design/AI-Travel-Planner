import { requireAuth } from "../../../../../lib/auth";
import { joinGroupByInviteCode, serializeGroup } from "../../../../../lib/groups";
import { problem } from "../../../../../lib/problem";

export async function POST(
  request: Request,
  context: { params: Promise<{ inviteCode: string }> },
): Promise<Response> {
  const { inviteCode } = await context.params;
  const instance = `/api/groups/join/${inviteCode}`;
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;

  const group = joinGroupByInviteCode(inviteCode, auth.user);
  if (!group) {
    return problem({
      slug: "invite-not-found",
      title: "Invite link not found",
      status: 404,
      detail: `No group matches invite code ${inviteCode}.`,
      instance,
    });
  }
  return Response.json(serializeGroup(group), { status: 200 });
}
