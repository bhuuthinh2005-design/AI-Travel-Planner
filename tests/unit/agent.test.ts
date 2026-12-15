import { describe, expect, it } from "vitest";
import { buildScheduleStage2, proposePlacesStage1, type AgentClock } from "../../lib/agent";
import { getDefaultDataset } from "../../lib/dataset";
import type { LlmClient } from "../../lib/llm";
import type { ToolSessionContext } from "../../lib/tools";

const dataset = getDefaultDataset();

function makeSession(overrides: Partial<ToolSessionContext> = {}): ToolSessionContext {
  return {
    sessionMemberId: "u-linh",
    sessionGroupId: "g-hcm-weekend",
    memberInterests: {
      "u-linh": ["history", "culture"],
      "u-minh": ["food", "street_food"],
    },
    visitedPlaceIds: {
      "u-linh": [],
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
    ...overrides,
  };
}

describe("agent loop with fake model (no network) — limits, money, and PII rules", () => {
  it("runs Stage 1 + Stage 2 with fake model, computes cost in code only, and sends zero PII", async () => {
    const fakeLlm: LlmClient = {
      model: "fake-flash",
      async generateJson(prompt) {
        if (prompt.includes("propose 8 to 12 places")) {
          return {
            model: "fake-flash",
            usage: { promptTokens: 500, completionTokens: 200 },
            text: JSON.stringify({
              candidates: [
                { placeId: "p001", score: 10, reasoning: "Matches history.", timeOfDay: "morning" },
                {
                  placeId: "p002",
                  score: 8,
                  reasoning: "Matches culture.",
                  timeOfDay: "afternoon",
                },
              ],
            }),
          };
        }
        // Even if the fake model tries to lie about perPersonCost, code MUST compute via compute_cost
        return {
          model: "fake-flash",
          usage: { promptTokens: 600, completionTokens: 150 },
          text: JSON.stringify({
            perPersonCost: { "u-linh": 1, "u-minh": 1 },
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

    const session = makeSession();
    const s1 = await proposePlacesStage1({
      requestId: "t-ok",
      session,
      dataset,
      llm: fakeLlm,
    });
    expect(s1.candidates.length).toBeGreaterThanOrEqual(8);
    expect(s1.candidates.length).toBeLessThanOrEqual(12);
    expect(s1.limitWarning).toBeNull();

    const s2 = await buildScheduleStage2({
      requestId: "t-ok",
      session,
      dataset,
      llm: fakeLlm,
      candidates: s1.candidates,
      pinnedPlaceIds: ["p001"],
      removedPlaceIds: ["p002"],
      existingToolLog: s1.toolLog,
      existingPrompts: s1.prompts,
      existingWeather: s1.weatherByDate,
    });

    expect(s2.violations).toEqual([]);
    expect(s2.limitWarning).toBeNull();
    // Money computed strictly by compute_cost (60,000 each, NOT the model's fake 1 VND)
    expect(s2.perPersonCost).toEqual({ "u-linh": 60_000, "u-minh": 60_000 });
    expect(s2.totalVnd).toBe(120_000);
    expect(s2.toolLog.length).toBeLessThanOrEqual(12);
    // Prompts contain ONLY places and interests, NEVER names or email addresses
    for (const p of s2.prompts) {
      expect(p).not.toContain("@");
      expect(p).not.toContain("Linh (Demo)");
      expect(p).not.toContain("Minh (Demo)");
    }
  });

  it("enforces the 2 repair rounds limit and returns best draft with a red warning", async () => {
    let calls = 0;
    const alwaysBadLlm: LlmClient = {
      model: "fake-bad",
      async generateJson() {
        calls++;
        // Always returns a stop outside opening hours (05:00-06:00) so validation fails every round
        return {
          model: "fake-bad",
          usage: { promptTokens: 100, completionTokens: 50 },
          text: JSON.stringify({
            stops: [
              {
                date: "2026-12-15",
                place: "p001",
                start: "05:00",
                end: "06:00",
                items: [{ item: "p001-m1" }],
              },
            ],
          }),
        };
      },
    };

    const res = await buildScheduleStage2({
      requestId: "t-repairs",
      session: makeSession(),
      dataset,
      llm: alwaysBadLlm,
      candidates: [
        {
          placeId: "p001",
          name: "War Remnants Museum",
          district: "Quận 3",
          type: "museum",
          setting: "indoor",
          score: 9,
          reasoning: "History.",
          timeOfDay: "morning",
        },
      ],
      pinnedPlaceIds: ["p001"],
      removedPlaceIds: [],
      existingToolLog: [
        { requestId: "t-repairs", seq: 1, tool: "get_profile", args: { member: "u-linh" } },
        { requestId: "t-repairs", seq: 2, tool: "get_weather", args: { date: "2026-12-15" } },
        { requestId: "t-repairs", seq: 3, tool: "search_places", args: { date: "2026-12-15" } },
      ],
      disableDeterministicFallback: true,
    });

    // Initial attempt + 2 repair rounds = 3 model calls max
    expect(calls).toBe(3);
    expect(res.repairRounds).toBe(2);
    expect(res.violations.some((v) => v.code === "CLOSED")).toBe(true);
    expect(res.limitWarning).toContain("Repair round limit (2)");
    expect(res.stops.length).toBe(1);
  });

  it("enforces the 12 tool calls limit and returns best draft with a red warning", async () => {
    const fakeLlm: LlmClient = {
      model: "fake-ok",
      async generateJson() {
        return {
          model: "fake-ok",
          usage: { promptTokens: 100, completionTokens: 50 },
          text: JSON.stringify({ stops: [] }),
        };
      },
    };

    // Start with 10 tool calls already used and 4 pinned places -> hits 12 tool calls immediately
    const existingLog = Array.from({ length: 10 }, (_, i) => ({
      requestId: "t-tools",
      seq: i + 1,
      tool: "search_places",
      args: {},
    }));

    const res = await buildScheduleStage2({
      requestId: "t-tools",
      session: makeSession(),
      dataset,
      llm: fakeLlm,
      candidates: [],
      pinnedPlaceIds: ["p001", "p002", "p003", "p004"],
      removedPlaceIds: [],
      existingToolLog: existingLog,
    });

    expect(res.toolLog.length).toBeLessThanOrEqual(12);
    expect(res.limitWarning).toContain("Tool call limit (12)");
  });

  it("enforces the 90 seconds time limit and returns best draft with a red warning", async () => {
    let now = 1_000_000;
    const fakeClock: AgentClock = { nowMs: () => now };
    const slowLlm: LlmClient = {
      model: "fake-slow",
      async generateJson() {
        now += 95_000; // simulate 95s model latency without real waiting
        return {
          model: "fake-slow",
          usage: { promptTokens: 100, completionTokens: 50 },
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

    const res = await buildScheduleStage2({
      requestId: "t-time",
      session: makeSession(),
      dataset,
      llm: slowLlm,
      candidates: [
        {
          placeId: "p001",
          name: "War Remnants Museum",
          district: "Quận 3",
          type: "museum",
          setting: "indoor",
          score: 9,
          reasoning: "History.",
          timeOfDay: "morning",
        },
      ],
      pinnedPlaceIds: ["p001"],
      removedPlaceIds: [],
      existingToolLog: [
        { requestId: "t-time", seq: 1, tool: "get_profile", args: { member: "u-linh" } },
        { requestId: "t-time", seq: 2, tool: "search_places", args: {} },
      ],
      clock: fakeClock,
      startMs: now,
    });

    expect(res.elapsedSeconds).toBeGreaterThanOrEqual(90);
    expect(res.limitWarning).toContain("Time limit (90s)");
  });
});
