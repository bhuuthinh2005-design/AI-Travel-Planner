import { randomBytes } from "node:crypto";
import { getAppState, saveAppState, type AppGroup, type UserAccount } from "./app-store";
import { problem } from "./problem";

export function lowestCapOfGroup(group: AppGroup): number | null {
  const caps = group.members
    .map((m) => m.capVnd)
    .filter((c): c is number => typeof c === "number" && Number.isSafeInteger(c) && c >= 0);
  return caps.length > 0 ? Math.min(...caps) : null;
}

export function serializeGroup(group: AppGroup) {
  return {
    ...group,
    lowestCapVnd: lowestCapOfGroup(group),
    invitePath: `/?invite=${encodeURIComponent(group.inviteCode)}`,
  };
}

export function listGroupsForUser(userId: string) {
  const state = getAppState();
  return Object.values(state.groups)
    .filter((g) => g.members.some((m) => m.userId === userId))
    .map(serializeGroup);
}

export function getGroupForMember(groupId: string, userId: string): AppGroup | null {
  const group = getAppState().groups[groupId];
  if (!group || !group.members.some((m) => m.userId === userId)) return null;
  return group;
}

export function createGroupForUser(
  user: UserAccount,
  name: string,
  groupTotalVnd: number,
): AppGroup {
  const state = getAppState();
  const id = `g-${randomBytes(4).toString("hex")}`;
  const inviteCode = `inv-${randomBytes(6).toString("hex")}`;
  const group: AppGroup = {
    id,
    name: name.trim(),
    inviteCode,
    groupTotalVnd,
    createdAt: new Date().toISOString(),
    members: [{ userId: user.id, displayName: user.displayName, capVnd: null }],
  };
  state.groups[id] = group;
  saveAppState();
  return group;
}

export function joinGroupByInviteCode(inviteCode: string, user: UserAccount): AppGroup | null {
  const state = getAppState();
  const group = Object.values(state.groups).find((g) => g.inviteCode === inviteCode);
  if (!group) return null;
  if (!group.members.some((m) => m.userId === user.id)) {
    group.members.push({
      userId: user.id,
      displayName: user.displayName,
      capVnd: null,
    });
    saveAppState();
  }
  return group;
}

export async function handleUpdateMemberCap(
  request: Request,
  user: UserAccount,
  groupId: string,
  memberId: string,
): Promise<Response> {
  const instance = `/api/groups/${groupId}/members/${memberId}/cap`;
  const group = getGroupForMember(groupId, user.id);
  if (!group) {
    return problem({
      slug: "group-not-found",
      title: "Group not found",
      status: 404,
      detail: `No group ${groupId} is visible to you.`,
      instance,
    });
  }

  // Rule P1: Each member may set a spending cap for themselves ONLY.
  if (memberId !== user.id) {
    return problem({
      slug: "cap-not-self",
      title: "Cannot change another member's spending cap",
      status: 403,
      detail: "Each member may set or clear only their own personal spending cap.",
      instance,
    });
  }

  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const capVnd = (parsed as { capVnd?: unknown } | undefined)?.capVnd;
  const validCap =
    capVnd === null || (typeof capVnd === "number" && Number.isSafeInteger(capVnd) && capVnd >= 0);
  if (!validCap) {
    return problem({
      slug: "invalid-request",
      title: "Invalid spending cap",
      status: 400,
      detail: "capVnd must be null or a non-negative integer in VND.",
      instance,
      extensions: { errors: [{ field: "capVnd", message: "Must be null or whole VND >= 0." }] },
    });
  }

  const member = group.members.find((m) => m.userId === user.id);
  if (member) {
    member.capVnd = capVnd;
    saveAppState();
  }
  return Response.json(serializeGroup(group), { status: 200 });
}
