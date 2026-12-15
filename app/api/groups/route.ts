import { requireAuth } from "../../../lib/auth";
import { createGroupForUser, listGroupsForUser, serializeGroup } from "../../../lib/groups";
import { problem } from "../../../lib/problem";

export async function GET(request: Request): Promise<Response> {
  const auth = requireAuth(request, "/api/groups");
  if ("response" in auth) return auth.response;
  return Response.json({ groups: listGroupsForUser(auth.user.id) });
}

export async function POST(request: Request): Promise<Response> {
  const instance = "/api/groups";
  const auth = requireAuth(request, instance);
  if ("response" in auth) return auth.response;

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const name = (parsed as { name?: unknown } | undefined)?.name;
  const groupTotalVnd = (parsed as { groupTotalVnd?: unknown } | undefined)?.groupTotalVnd;

  const errors: { field: string; message: string }[] = [];
  if (typeof name !== "string" || name.trim().length === 0) {
    errors.push({ field: "name", message: "Required non-empty string." });
  }
  if (
    typeof groupTotalVnd !== "number" ||
    !Number.isSafeInteger(groupTotalVnd) ||
    groupTotalVnd < 0
  ) {
    errors.push({ field: "groupTotalVnd", message: "Required non-negative integer in VND." });
  }
  if (errors.length > 0) {
    return problem({
      slug: "invalid-request",
      title: "Invalid group payload",
      status: 400,
      detail: "Group name or groupTotalVnd is invalid.",
      instance,
      extensions: { errors },
    });
  }

  const created = createGroupForUser(auth.user, name as string, groupTotalVnd as number);
  return Response.json(serializeGroup(created), { status: 201 });
}
