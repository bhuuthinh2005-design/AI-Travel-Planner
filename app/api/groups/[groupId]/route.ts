import { saveAppState } from "../../../../lib/app-store";
import { requireAuth } from "../../../../lib/auth";
import { getGroupForMember, serializeGroup } from "../../../../lib/groups";
import { problem } from "../../../../lib/problem";

export async function GET(
  request: Request,
  context: { params: Promise<{ groupId: string }> },
): Promise<Response> {
  const { groupId } = await context.params;
  const instance = `/api/groups/${groupId}`;
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;

  const group = getGroupForMember(groupId, auth.user.id);
  if (!group) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: `No group ${groupId} is visible to you.`,
      instance,
    });
  }
  return Response.json(serializeGroup(group));
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ groupId: string }> },
): Promise<Response> {
  const { groupId } = await context.params;
  const instance = `/api/groups/${groupId}`;
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;

  const group = getGroupForMember(groupId, auth.user.id);
  if (!group) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: `No group ${groupId} is visible to you.`,
      instance,
    });
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const groupTotalVnd = (parsed as { groupTotalVnd?: unknown } | undefined)?.groupTotalVnd;
  if (
    typeof groupTotalVnd !== "number" ||
    !Number.isSafeInteger(groupTotalVnd) ||
    groupTotalVnd < 0
  ) {
    return problem({
      slug: "invalid-request",
      title: "Invalid group total",
      status: 400,
      detail: "groupTotalVnd must be a non-negative integer in VND.",
      instance,
      extensions: { errors: [{ field: "groupTotalVnd", message: "Required whole VND >= 0." }] },
    });
  }

  group.groupTotalVnd = groupTotalVnd;
  saveAppState();
  return Response.json(serializeGroup(group));
}
