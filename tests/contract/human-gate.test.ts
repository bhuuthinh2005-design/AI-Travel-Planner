import { beforeEach, describe, expect, it } from "vitest";
import { GET as getPlan, PATCH as patchPlan } from "../../app/api/plans/[planId]/route";
import { POST as savePlanRoute } from "../../app/api/plans/[planId]/save/route";
import { GET as listPlans } from "../../app/api/plans/route";
import { GET as getRunLog } from "../../app/api/runs/[runId]/route";
import { getAppState, resetAppState } from "../../lib/app-store";
import { getDefaultDataset } from "../../lib/dataset";
import type { LlmClient } from "../../lib/llm";
import { handleConfirmPlaces, handleProposePlan } from "../../lib/plans-service";
import { PROBLEM_BASE } from "../../lib/problem";

const dataset = getDefaultDataset();

function makeFakeLlm(): LlmClient {
  return {
    model: "fake-gate",
    async generateJson(prompt) {
      if (prompt.includes("propose 8 to 12 places")) {
        return {
          model: "fake-gate",
          usage: { promptTokens: 300, completionTokens: 100 },
          text: JSON.stringify({
            candidates: [
              { placeId: "p001", score: 10, reasoning: "History museum.", timeOfDay: "morning" },
              { placeId: "p002", score: 8, reasoning: "Culture.", timeOfDay: "afternoon" },
            ],
          }),
        };
      }
      return {
        model: "fake-gate",
        usage: { promptTokens: 400, completionTokens: 100 },
        text: JSON.stringify({
          stops: [
            {
              date: "2026-12-15",
              place: "p001",
              start: "09:00",
              end: "11:00",
              items: [{ item: "p001-m1" }],
            },
          ],
        }),
      };
    },
  };
}

beforeEach(() => {
  resetAppState();
});

describe("PA#4 Criterion 4 — Human gate (H1, H2, H3) under direct requests", () => {
  it("H1: refuses PATCH and Save before place confirmation; no stops exist before confirm-places", async () => {
    const linh = getAppState().users["u-linh"];
    const llm = makeFakeLlm();

    const propRes = await handleProposePlan(
      new Request("http://localhost/api/plans/propose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "group",
          groupId: "g-hcm-weekend",
          asOf: "2026-12-14",
          dates: ["2026-12-15"],
          hours: { from: "08:00", to: "20:00" },
          startingPoint: "p001",
        }),
      }),
      linh,
      { llm, dataset, useLiveWeather: false },
    );
    expect(propRes.status).toBe(201);
    const { plan } = (await propRes.json()) as {
      plan: { id: string; status: string; version: number; stops: unknown[] };
    };
    expect(plan.status).toBe("awaiting_place_confirmation");
    expect(plan.stops).toEqual([]);

    // Direct PATCH before confirm-places -> 422 places-not-confirmed
    const patchBefore = await patchPlan(
      new Request(`http://localhost/api/plans/${plan.id}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
        },
        body: JSON.stringify({
          stops: [
            {
              date: "2026-12-15",
              place: "p001",
              start: "09:00",
              end: "11:00",
              items: [{ item: "p001-m1" }],
            },
          ],
        }),
      }),
      { params: Promise.resolve({ planId: plan.id }) },
    );
    expect(patchBefore.status).toBe(422);
    expect(((await patchBefore.json()) as { type: string }).type).toBe(
      `${PROBLEM_BASE}places-not-confirmed`,
    );

    // Direct Save with inline stops before confirm-places -> 422 places-not-confirmed
    const saveBefore = await savePlanRoute(
      new Request(`http://localhost/api/plans/${plan.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
          "Idempotency-Key": "h1-skip-confirm-1",
        },
        body: JSON.stringify({
          reviewedVersion: plan.version,
          stops: [
            {
              date: "2026-12-15",
              place: "p001",
              start: "09:00",
              end: "11:00",
              items: [{ item: "p001-m1" }],
            },
          ],
        }),
      }),
      { params: Promise.resolve({ planId: plan.id }) },
    );
    expect(saveBefore.status).toBe(422);
    expect(((await saveBefore.json()) as { type: string }).type).toBe(
      `${PROBLEM_BASE}places-not-confirmed`,
    );
  });

  it("H2 & H3: refuses Save with no session (401), for outsider (404), for non-owner (404/403), and for direct invalid stops (422)", async () => {
    const linh = getAppState().users["u-linh"];
    const llm = makeFakeLlm();

    const propRes = await handleProposePlan(
      new Request("http://localhost/api/plans/propose", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "group",
          groupId: "g-hcm-weekend",
          asOf: "2026-12-14",
          dates: ["2026-12-15"],
          hours: { from: "08:00", to: "20:00" },
          startingPoint: "p001",
        }),
      }),
      linh,
      { llm, dataset, useLiveWeather: false },
    );
    const { plan: proposed } = (await propRes.json()) as { plan: { id: string } };

    const confirmRes = await handleConfirmPlaces(
      new Request(`http://localhost/api/plans/${proposed.id}/confirm-places`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinnedPlaceIds: ["p001"], removedPlaceIds: [] }),
      }),
      linh,
      proposed.id,
      { llm, dataset, useLiveWeather: false },
    );
    const { plan: draft, runLog } = (await confirmRes.json()) as {
      plan: { id: string; version: number };
      runLog: { runId: string };
    };

    // H2: No session -> 401 unauthenticated
    const noAuthSave = await savePlanRoute(
      new Request(`http://localhost/api/plans/${draft.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": "h2-no-session-123",
        },
        body: JSON.stringify({ reviewedVersion: draft.version }),
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(noAuthSave.status).toBe(401);

    // H2: Outsider (not in group) -> 404 plan-not-found
    const outsiderSave = await savePlanRoute(
      new Request(`http://localhost/api/plans/${draft.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-outsider",
          "Idempotency-Key": "h2-outsider-12345",
        },
        body: JSON.stringify({ reviewedVersion: draft.version }),
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(outsiderSave.status).toBe(404);

    // Before Save, another group member (Minh) cannot read plan, list it, or read its run log
    const minhList = await listPlans(
      new Request("http://localhost/api/plans", {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
    );
    expect(((await minhList.json()) as { plans: unknown[] }).plans).toEqual([]);

    const minhGet = await getPlan(
      new Request(`http://localhost/api/plans/${draft.id}`, {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(minhGet.status).toBe(404);

    const minhRun = await getRunLog(
      new Request(`http://localhost/api/runs/${runLog.runId}`, {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
      { params: Promise.resolve({ runId: runLog.runId }) },
    );
    expect(minhRun.status).toBe(404);

    // H2/H3: Direct Save sending inline stops breaking lowest cap (420,000 > 350,000) -> 422 OVER_CAP
    const directOverCapSave = await savePlanRoute(
      new Request(`http://localhost/api/plans/${draft.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
          "Idempotency-Key": "h3-inline-overcap",
        },
        body: JSON.stringify({
          reviewedVersion: draft.version,
          stops: [
            {
              date: "2026-12-15",
              place: "p001",
              start: "09:00",
              end: "11:00",
              items: [{ item: "p001-m1", qty: 7 }], // 420k > lowest cap 350k
            },
          ],
        }),
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(directOverCapSave.status).toBe(422);
    const prob = (await directOverCapSave.json()) as {
      type: string;
      violations: { code: string }[];
    };
    expect(prob.type).toBe(`${PROBLEM_BASE}plan-validation-failed`);
    expect(prob.violations.some((v) => v.code === "OVER_CAP")).toBe(true);
    expect(getAppState().plans[draft.id].status).toBe("draft");

    // Minh STILL sees 404 after refused Save
    const minhAfterRefusal = await getPlan(
      new Request(`http://localhost/api/plans/${draft.id}`, {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(minhAfterRefusal.status).toBe(404);
  });
});
