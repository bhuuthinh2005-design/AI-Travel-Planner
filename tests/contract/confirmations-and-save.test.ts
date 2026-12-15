import { beforeEach, describe, expect, it } from "vitest";
import { GET as getPlan, PATCH as patchPlan } from "../../app/api/plans/[planId]/route";
import { POST as savePlanRoute } from "../../app/api/plans/[planId]/save/route";
import { GET as listPlans } from "../../app/api/plans/route";
import { getAppState, resetAppState } from "../../lib/app-store";
import { getDefaultDataset } from "../../lib/dataset";
import type { LlmClient } from "../../lib/llm";
import { handleConfirmPlaces, handleProposePlan } from "../../lib/plans-service";
import { PROBLEM_BASE } from "../../lib/problem";

const dataset = getDefaultDataset();

function makeFakeLlm(): LlmClient {
  return {
    model: "fake-flash",
    async generateJson(prompt) {
      if (prompt.includes("propose 8 to 12 places")) {
        return {
          model: "fake-flash",
          usage: { promptTokens: 400, completionTokens: 150 },
          text: JSON.stringify({
            candidates: [
              { placeId: "p001", score: 10, reasoning: "History museum.", timeOfDay: "morning" },
              {
                placeId: "p002",
                score: 9,
                reasoning: "Historic landmark.",
                timeOfDay: "afternoon",
              },
            ],
          }),
        };
      }
      return {
        model: "fake-flash",
        usage: { promptTokens: 500, completionTokens: 120 },
        text: JSON.stringify({
          stops: [
            {
              date: "2026-12-15",
              place: "p001",
              start: "09:00",
              end: "11:00",
              items: [{ item: "p001-m1" }], // 60,000 VND per person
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

describe("two confirmations, draft isolation, manual edit re-validation, and Save", () => {
  it("enforces Confirmation 1 before Save, hides draft from second member, honors pin/remove, and shares once on Save", async () => {
    const linh = getAppState().users["u-linh"];
    const llm = makeFakeLlm();

    // 1. Propose 8-12 places -> stops at awaiting_place_confirmation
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
    const { plan: proposed } = (await propRes.json()) as {
      plan: { id: string; status: string; version: number; candidates: { placeId: string }[] };
    };
    expect(proposed.status).toBe("awaiting_place_confirmation");
    expect(proposed.candidates.length).toBeGreaterThanOrEqual(8);
    expect(proposed.candidates.length).toBeLessThanOrEqual(12);

    // Human gate H1: Trying to Save before Confirmation 1 is refused with 422 places-not-confirmed
    const prematureSave = await savePlanRoute(
      new Request(`http://localhost/api/plans/${proposed.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
          "Idempotency-Key": "premature-12345",
        },
        body: JSON.stringify({ reviewedVersion: proposed.version }),
      }),
      { params: Promise.resolve({ planId: proposed.id }) },
    );
    expect(prematureSave.status).toBe(422);
    expect(((await prematureSave.json()) as { type: string }).type).toBe(
      `${PROBLEM_BASE}places-not-confirmed`,
    );

    // 2. Confirm places: pin p001, remove p002
    const confirmRes = await handleConfirmPlaces(
      new Request(`http://localhost/api/plans/${proposed.id}/confirm-places`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinnedPlaceIds: ["p001"], removedPlaceIds: ["p002"] }),
      }),
      linh,
      proposed.id,
      { llm, dataset, useLiveWeather: false },
    );
    expect(confirmRes.status).toBe(200);
    const { plan: draft } = (await confirmRes.json()) as {
      plan: { id: string; status: string; version: number; stops: { place: string }[] };
    };
    expect(draft.status).toBe("draft");
    expect(draft.stops.some((s) => s.place === "p001")).toBe(true);
    expect(draft.stops.some((s) => s.place === "p002")).toBe(false);

    // Draft isolation (Criterion 3): Second member (Minh) sees NOTHING via direct API requests before Save
    const minhListBefore = await listPlans(
      new Request("http://localhost/api/plans", {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
    );
    expect(((await minhListBefore.json()) as { plans: unknown[] }).plans).toEqual([]);

    const minhGetBefore = await getPlan(
      new Request(`http://localhost/api/plans/${draft.id}`, {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(minhGetBefore.status).toBe(404);

    // 3. Save twice with same Idempotency-Key -> shares ONCE and second member now sees it
    const save1 = await savePlanRoute(
      new Request(`http://localhost/api/plans/${draft.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
          "Idempotency-Key": "save-pa3-12345678",
        },
        body: JSON.stringify({ reviewedVersion: draft.version }),
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(save1.status).toBe(200);
    const save1Json = (await save1.json()) as {
      status: string;
      savedAt: string;
      sharedWith: string[];
    };
    expect(save1Json.status).toBe("saved");
    expect(save1Json.sharedWith).toEqual(["u-linh", "u-minh", "u-an", "u-khang"]);

    const save2 = await savePlanRoute(
      new Request(`http://localhost/api/plans/${draft.id}/save`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer tok-demo-linh",
          "Idempotency-Key": "save-pa3-12345678",
        },
        body: JSON.stringify({ reviewedVersion: draft.version }),
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(save2.status).toBe(200);
    expect(save2.headers.get("idempotent-replayed")).toBe("true");
    expect(((await save2.json()) as { savedAt: string }).savedAt).toBe(save1Json.savedAt);

    // Now Minh sees the saved plan via direct request
    const minhGetAfter = await getPlan(
      new Request(`http://localhost/api/plans/${draft.id}`, {
        headers: { Authorization: "Bearer tok-demo-minh" },
      }),
      { params: Promise.resolve({ planId: draft.id }) },
    );
    expect(minhGetAfter.status).toBe(200);
  });

  it("refuses direct Save of user-edited invalid schedules (closed, over lowest cap, travel gap, invented place, invented item)", async () => {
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
    const { plan: draft } = (await confirmRes.json()) as { plan: { id: string; version: number } };

    const invalidCases: [string, unknown[], string][] = [
      [
        "closed place",
        [
          {
            date: "2026-12-15",
            place: "p001",
            start: "18:00",
            end: "19:30",
            items: [{ item: "p001-m1" }],
          },
        ],
        "CLOSED",
      ],
      [
        "member over lowest cap (350k)",
        [
          {
            date: "2026-12-15",
            place: "p001",
            start: "09:00",
            end: "11:00",
            items: [{ item: "p001-m1", qty: 7 }], // 420k > lowest cap 350k
          },
        ],
        "OVER_CAP",
      ],
      [
        "travel gap too short",
        [
          {
            date: "2026-12-15",
            place: "p001",
            start: "09:00",
            end: "10:00",
            items: [{ item: "p001-m1" }],
          },
          {
            date: "2026-12-15",
            place: "p002",
            start: "10:01",
            end: "11:00",
            items: [{ item: "p002-m1" }],
          },
        ],
        "TRAVEL_TIME",
      ],
      [
        "invented place",
        [{ date: "2026-12-15", place: "p-invented", start: "09:00", end: "10:00", items: [] }],
        "PLACE_NOT_FOUND",
      ],
      [
        "invented item",
        [
          {
            date: "2026-12-15",
            place: "p001",
            start: "09:00",
            end: "10:00",
            items: [{ item: "p001-ghost" }],
          },
        ],
        "ITEM_NOT_FOUND",
      ],
    ];

    for (let i = 0; i < invalidCases.length; i++) {
      const [, badStops, expectedCode] = invalidCases[i];
      // User edits draft via PATCH
      const editRes = await patchPlan(
        new Request(`http://localhost/api/plans/${draft.id}`, {
          method: "PATCH",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer tok-demo-linh",
          },
          body: JSON.stringify({ stops: badStops }),
        }),
        { params: Promise.resolve({ planId: draft.id }) },
      );
      expect(editRes.status).toBe(200);
      const edited = (await editRes.json()) as { plan: { version: number } };
      const currentVersion = edited.plan.version;

      // Trying to Save MUST be refused with 422 plan-validation-failed naming the rule
      const saveRes = await savePlanRoute(
        new Request(`http://localhost/api/plans/${draft.id}/save`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer tok-demo-linh",
            "Idempotency-Key": `bad-case-${i}-123456`,
          },
          body: JSON.stringify({ reviewedVersion: currentVersion }),
        }),
        { params: Promise.resolve({ planId: draft.id }) },
      );
      expect(saveRes.status).toBe(422);
      const prob = (await saveRes.json()) as {
        type: string;
        violations: { code: string }[];
      };
      expect(prob.type).toBe(`${PROBLEM_BASE}plan-validation-failed`);
      expect(prob.violations.some((v) => v.code === expectedCode)).toBe(true);
      expect(getAppState().plans[draft.id].status).toBe("draft");
    }
  });
});
