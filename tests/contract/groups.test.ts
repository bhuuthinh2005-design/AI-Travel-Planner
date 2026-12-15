import { beforeEach, describe, expect, it } from "vitest";
import { POST as login } from "../../app/api/auth/login/route";
import { PUT as updateCap } from "../../app/api/groups/[groupId]/members/[memberId]/cap/route";
import { GET as getGroup, PATCH as patchGroup } from "../../app/api/groups/[groupId]/route";
import { POST as joinGroup } from "../../app/api/groups/join/[inviteCode]/route";
import { GET as listGroups, POST as createGroup } from "../../app/api/groups/route";
import { resetAppState } from "../../lib/app-store";
import { PROBLEM_BASE } from "../../lib/problem";

beforeEach(() => {
  resetAppState();
});

describe("auth, groups, invite links and personal spending caps (Rule P1)", () => {
  it("logs in seeded demo accounts and supports Bearer or cookie auth", async () => {
    const res = await login(
      new Request("http://localhost/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "linh.demo@atp.example", password: "demo-pass-linh" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toContain("atp_session=tok-demo-linh");
    const json = (await res.json()) as { token: string; user: { id: string } };
    expect(json.user.id).toBe("u-linh");
    expect(json.token).toBe("tok-demo-linh");
  });

  it("creates a group, invites a second account by link, and updates group total", async () => {
    const createRes = await createGroup(
      new Request("http://localhost/api/groups", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
        },
        body: JSON.stringify({ name: "Saigon Food Trip", groupTotalVnd: 1_200_000 }),
      }),
    );
    expect(createRes.status).toBe(201);
    const created = (await createRes.json()) as { id: string; inviteCode: string };
    expect(created.inviteCode).toBeTruthy();

    // Outsider cannot read before joining (404)
    const beforeJoin = await getGroup(new Request(`http://localhost/api/groups/${created.id}`), {
      params: Promise.resolve({ groupId: created.id }),
    });
    expect(beforeJoin.status).toBe(401);

    const beforeJoinAuthed = await getGroup(
      new Request(`http://localhost/api/groups/${created.id}`, {
        headers: { Authorization: "Bearer tok-demo-outsider" },
      }),
      { params: Promise.resolve({ groupId: created.id }) },
    );
    expect(beforeJoinAuthed.status).toBe(404);

    // Join via invite link
    const joinRes = await joinGroup(
      new Request(`http://localhost/api/groups/join/${created.inviteCode}`, {
        method: "POST",
        headers: { Authorization: "Bearer tok-demo-outsider" },
      }),
      { params: Promise.resolve({ inviteCode: created.inviteCode }) },
    );
    expect(joinRes.status).toBe(200);
    const joined = (await joinRes.json()) as { members: { userId: string }[] };
    expect(joined.members.map((m) => m.userId)).toContain("u-outsider");

    // Update group total
    const patchRes = await patchGroup(
      new Request(`http://localhost/api/groups/${created.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-outsider",
        },
        body: JSON.stringify({ groupTotalVnd: 1_500_000 }),
      }),
      { params: Promise.resolve({ groupId: created.id }) },
    );
    expect(patchRes.status).toBe(200);
    expect(((await patchRes.json()) as { groupTotalVnd: number }).groupTotalVnd).toBe(1_500_000);
  });

  it("Rule P1: allows changing own cap and refuses changing another member's cap with 403", async () => {
    // Linh sets her own cap -> 200
    const selfRes = await updateCap(
      new Request("http://localhost/api/groups/g-hcm-weekend/members/u-linh/cap", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
        },
        body: JSON.stringify({ capVnd: 300_000 }),
      }),
      { params: Promise.resolve({ groupId: "g-hcm-weekend", memberId: "u-linh" }) },
    );
    expect(selfRes.status).toBe(200);
    const updated = (await selfRes.json()) as { lowestCapVnd: number };
    expect(updated.lowestCapVnd).toBe(300_000);

    // Linh tries to change Minh's cap -> 403 cap-not-self
    const otherRes = await updateCap(
      new Request("http://localhost/api/groups/g-hcm-weekend/members/u-minh/cap", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
        },
        body: JSON.stringify({ capVnd: 999_000 }),
      }),
      { params: Promise.resolve({ groupId: "g-hcm-weekend", memberId: "u-minh" }) },
    );
    expect(otherRes.status).toBe(403);
    const prob = (await otherRes.json()) as { type: string };
    expect(prob.type).toBe(`${PROBLEM_BASE}cap-not-self`);

    // Outsider tries to change cap in a group they are not in -> 404 group-not-found
    const outsiderRes = await updateCap(
      new Request("http://localhost/api/groups/g-hcm-weekend/members/u-outsider/cap", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-outsider",
        },
        body: JSON.stringify({ capVnd: 100_000 }),
      }),
      { params: Promise.resolve({ groupId: "g-hcm-weekend", memberId: "u-outsider" }) },
    );
    expect(outsiderRes.status).toBe(404);

    // Lists only caller's groups
    const listRes = await listGroups(
      new Request("http://localhost/api/groups", {
        headers: { Authorization: "Bearer tok-demo-linh" },
      }),
    );
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { groups: { id: string }[] };
    expect(listed.groups.map((g) => g.id)).toEqual(["g-hcm-weekend"]);
  });
});
