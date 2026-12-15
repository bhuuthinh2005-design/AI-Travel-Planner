import { describe, expect, it } from "vitest";
import { getDefaultDataset, type Dataset } from "../../lib/dataset";
import { executeTool, validateToolCallArgs, type ToolSessionContext } from "../../lib/tools";

const dataset = getDefaultDataset();

function makeSession(): ToolSessionContext {
  return {
    sessionMemberId: "u-linh",
    sessionGroupId: "g-hcm-weekend",
    memberInterests: {
      "u-linh": ["history", "culture"],
      "u-minh": ["food", "street_food"],
    },
    visitedPlaceIds: {
      "u-linh": ["p001"],
      "u-minh": [],
    },
    scheduleContext: {
      asOf: "2026-12-14",
      dates: ["2026-12-15"],
      hours: { from: "08:00", to: "20:00" },
      startingPoint: "p001",
      budget: {
        kind: "group",
        total: 600_000,
        members: [
          { id: "u-linh", cap: 300_000 },
          { id: "u-minh", cap: 200_000 },
        ],
      },
    },
    useLiveWeather: false,
  };
}

describe("seven session-bound JSON tools", () => {
  it("validates every tool argument strictly (rejects unknown tools, extra args, bad types)", () => {
    expect(validateToolCallArgs("drop_table", {})).not.toBeNull();
    expect(validateToolCallArgs("get_profile", {})).not.toBeNull();
    expect(validateToolCallArgs("get_profile", { member: "me", extra: 1 })).not.toBeNull();
    expect(validateToolCallArgs("search_places", { priceLevel: 5 })).not.toBeNull();
    expect(validateToolCallArgs("search_places", { setting: "both" })).not.toBeNull();
    expect(validateToolCallArgs("get_weather", { date: "2026-12-15", hour: 25 })).not.toBeNull();
    expect(validateToolCallArgs("get_menu", { place: "" })).not.toBeNull();
    expect(validateToolCallArgs("get_travel_time", { from: "p001" })).not.toBeNull();
  });

  it("get_profile derives identity strictly from session and never leaks outsiders or PII", async () => {
    const session = makeSession();
    // Even if model injection asks for "u-outsider", tool returns ONLY session group profiles
    const res = await executeTool("get_profile", { member: "u-outsider" }, session, dataset);
    expect(res.ok).toBe(true);
    const json = JSON.stringify(res.data);
    expect(json).not.toContain("u-outsider");
    expect(json).not.toContain("@");
    expect(json).not.toContain("Linh (Demo)");
    expect(json).toContain("history");
    expect(json).toContain("street_food");
  });

  it("search_places never offers a place missing hours, ticket price, or menu (Rule P4)", async () => {
    const base = dataset.places.get("p001")!;
    const broken = {
      ...base,
      id: "p-broken",
      openHours: null,
      notCandidateReason: "opening hours unknown",
    };
    const customDs: Dataset = { ...dataset, placeList: [base, broken] };
    const res = await executeTool("search_places", { type: "museum" }, makeSession(), customDs);
    expect(res.ok).toBe(true);
    const data = res.data as { places: { id: string }[] };
    expect(data.places.map((p) => p.id)).toEqual(["p001"]);
  });

  it("executes get_menu, get_travel_time, get_weather, compute_cost, and validate_plan", async () => {
    const session = makeSession();

    const menuRes = await executeTool("get_menu", { place: "p001" }, session, dataset);
    expect(menuRes.ok).toBe(true);
    expect((menuRes.data as { items: unknown[] }).items.length).toBeGreaterThan(0);

    const travelRes = await executeTool(
      "get_travel_time",
      { from: "p001", to: "p002" },
      session,
      dataset,
    );
    expect(travelRes.ok).toBe(true);
    expect((travelRes.data as { minutes: number }).minutes).toBeGreaterThanOrEqual(0);

    const weatherRes = await executeTool(
      "get_weather",
      { date: "2026-12-15", hour: 10 },
      session,
      dataset,
    );
    expect(weatherRes.ok).toBe(true);
    expect((weatherRes.data as { forecastAvailable: boolean }).forecastAvailable).toBe(true);

    const stops = [
      {
        date: "2026-12-15",
        place: "p001",
        start: "09:00",
        end: "11:00",
        items: [{ item: "p001-m1" }],
      },
    ];
    const costRes = await executeTool("compute_cost", { stops }, session, dataset);
    expect(costRes.ok).toBe(true);
    expect((costRes.data as { perPersonCost: Record<string, number> }).perPersonCost).toEqual({
      "u-linh": 60_000,
      "u-minh": 60_000,
    });

    const valRes = await executeTool("validate_plan", { stops }, session, dataset);
    expect(valRes.ok).toBe(true);
    expect((valRes.data as { valid: boolean }).valid).toBe(true);
  });
});
