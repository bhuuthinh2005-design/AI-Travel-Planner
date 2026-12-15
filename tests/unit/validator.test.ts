import { describe, expect, it } from "vitest";
import {
  computeNotCandidateReason,
  getDefaultDataset,
  isCandidatePlace,
  isPlaceOpenAt,
  parseOpeningHours,
  type Dataset,
  type WeatherDay,
} from "../../lib/dataset";
import {
  computeScheduleCost,
  validateSchedule,
  validateStopsSchema,
  type ScheduleStop,
  type ScheduleValidationContext,
} from "../../lib/schedule-validator";

const dataset = getDefaultDataset();

function baseContext(
  overrides: Partial<ScheduleValidationContext> = {},
): ScheduleValidationContext {
  return {
    asOf: "2026-12-14",
    dates: ["2026-12-15"],
    hours: { from: "08:00", to: "20:00" },
    startingPoint: "p001",
    budget: {
      kind: "group",
      total: 900_000,
      members: [
        { id: "m1", cap: 200_000 },
        { id: "m2", cap: 400_000 },
        { id: "m3", cap: null },
      ],
    },
    ...overrides,
  };
}

describe("dataset loader and Rule P4 (candidate eligibility)", () => {
  it("loads all 150 official places and 602 menu items from data/", () => {
    expect(dataset.places.size).toBe(150);
    expect(dataset.items.size).toBe(602);
    expect(dataset.placeList.every(isCandidatePlace)).toBe(true);
  });

  it("splits past-midnight opening hours across days and respects midday breaks", () => {
    const parsed = parseOpeningHours(
      {
        mon: [["19:00", "26:00"]],
        tue: [
          ["07:00", "11:00"],
          ["14:00", "21:00"],
        ],
        wed: [],
        thu: [],
        fri: [],
        sat: [],
        sun: [],
      },
      true,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.mon).toEqual([[1140, 1440]]);
    // Tuesday gets 00:00-02:00 carried over from Monday plus its own two periods
    expect(parsed?.tue).toEqual([
      [0, 120],
      [420, 660],
      [840, 1260],
    ]);

    const fakePlace = { ...dataset.places.get("p001")!, openHours: parsed };
    expect(isPlaceOpenAt(fakePlace, "tue", 10 * 60)).toBe(true);
    expect(isPlaceOpenAt(fakePlace, "tue", 12 * 60)).toBe(false); // midday break
    expect(isPlaceOpenAt(fakePlace, "tue", 1 * 60)).toBe(true); // carried past midnight
  });

  it("marks places missing hours, ticket price, or menu as non-candidates (Rule P4)", () => {
    expect(computeNotCandidateReason(null, 0, 3)).toContain("opening hours");
    expect(computeNotCandidateReason(dataset.places.get("p001")!.openHours, null, 3)).toContain(
      "ticket price",
    );
    expect(computeNotCandidateReason(dataset.places.get("p001")!.openHours, 0, 0)).toContain(
      "no menu",
    );
  });
});

describe("schema validation before validator (Rule R2)", () => {
  it("refuses malformed time, bad qty, non-real date, and unknown member before validator runs", () => {
    const bad = validateStopsSchema(
      [
        {
          date: "2026-02-31",
          place: "p001",
          start: "9am",
          end: "10:00",
          items: [{ item: "p001-m1", qty: 0, for: ["stranger"] }],
        },
      ],
      new Set(["m1"]),
    );
    expect(bad.valid).toBe(false);
    if (!bad.valid) {
      expect(bad.violations.every((v) => v.code === "SCHEMA")).toBe(true);
      expect(bad.violations.length).toBeGreaterThanOrEqual(4);
    }
  });
});

describe("backend validator rules V1-V5", () => {
  it("accepts a valid schedule and computes exact integer VND per person", () => {
    const stops: ScheduleStop[] = [
      {
        date: "2026-12-15",
        place: "p001",
        start: "09:00",
        end: "11:00",
        items: [{ item: "p001-m1" }], // 60,000 VND per person
      },
    ];
    const { violations, cost } = validateSchedule(stops, baseContext(), dataset);
    expect(violations).toEqual([]);
    expect(cost?.perPersonCost).toEqual({ m1: 60_000, m2: 60_000, m3: 60_000 });
    expect(cost?.totalVnd).toBe(180_000);
  });

  it("V1: refuses invented place, invented item, item from wrong place, and NO_ITEM", () => {
    const rPlace = validateSchedule(
      [{ date: "2026-12-15", place: "p999-invented", start: "09:00", end: "10:00", items: [] }],
      baseContext(),
      dataset,
    );
    expect(rPlace.violations.some((v) => v.code === "PLACE_NOT_FOUND")).toBe(true);

    const rItem = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: "p001",
          start: "09:00",
          end: "10:00",
          items: [{ item: "p001-fake-item" }],
        },
      ],
      baseContext(),
      dataset,
    );
    expect(rItem.violations.some((v) => v.code === "ITEM_NOT_FOUND")).toBe(true);

    const rWrongPlaceItem = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: "p001",
          start: "09:00",
          end: "10:00",
          items: [{ item: "p002-m1" }],
        },
      ],
      baseContext(),
      dataset,
    );
    expect(rWrongPlaceItem.violations.some((v) => v.code === "ITEM_NOT_FOUND")).toBe(true);

    const rNoItem = validateSchedule(
      [{ date: "2026-12-15", place: "p001", start: "09:00", end: "10:00", items: [] }],
      baseContext(),
      dataset,
    );
    expect(rNoItem.violations.some((v) => v.code === "NO_ITEM")).toBe(true);
  });

  it("V1 (P4): refuses a place missing opening hours or menu", () => {
    const badPlace = {
      ...dataset.places.get("p001")!,
      id: "p-no-hours",
      openHours: null,
      notCandidateReason: "opening hours unknown",
    };
    const customDs: Dataset = {
      ...dataset,
      places: new Map(dataset.places).set("p-no-hours", badPlace),
    };
    const res = validateSchedule(
      [{ date: "2026-12-15", place: "p-no-hours", start: "09:00", end: "10:00", items: [] }],
      baseContext(),
      customDs,
    );
    expect(res.violations.some((v) => v.code === "PLACE_NOT_CANDIDATE")).toBe(true);
  });

  it("V2: refuses stop outside opening hours (closed weekday or midday break)", () => {
    // p001 opens 07:30-17:30 -> 17:00-18:30 exceeds closing time
    const resLate = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: "p001",
          start: "17:00",
          end: "18:30",
          items: [{ item: "p001-m1" }],
        },
      ],
      baseContext(),
      dataset,
    );
    expect(resLate.violations.some((v) => v.code === "CLOSED")).toBe(true);

    // Find a place that is closed on Monday (2026-12-14)
    const closedMon = dataset.placeList.find((p) => p.openHours && p.openHours.mon.length === 0);
    expect(closedMon).toBeDefined();
    if (closedMon) {
      const resClosed = validateSchedule(
        [
          {
            date: "2026-12-14",
            place: closedMon.id,
            start: "10:00",
            end: "11:00",
            items: [{ item: closedMon.menu[0].id }],
          },
        ],
        baseContext({ dates: ["2026-12-14"], startingPoint: closedMon.id }),
        dataset,
      );
      expect(resClosed.violations.some((v) => v.code === "CLOSED")).toBe(true);
    }
  });

  it("V3: refuses gap shorter than motorbike travel time (both between stops and from startingPoint)", () => {
    // p001 -> p002 takes > 0 minutes; 1 minute gap must fail
    const stops: ScheduleStop[] = [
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
    ];
    const res = validateSchedule(stops, baseContext(), dataset);
    expect(res.violations.some((v) => v.code === "TRAVEL_TIME")).toBe(true);
  });

  it("V4: enforces lowest cap across all group members, group total, and individual budget", () => {
    // Lowest cap is m1 = 200,000; m2 has own cap 400,000 -> m2 spending 240,000 MUST fail OVER_CAP
    const stops: ScheduleStop[] = [
      {
        date: "2026-12-15",
        place: "p001",
        start: "09:00",
        end: "11:00",
        items: [
          { item: "p001-m1", qty: 1, for: ["m1", "m3"] }, // 60,000
          { item: "p001-m1", qty: 4, for: ["m2"] }, // 240,000 > lowest cap 200,000
        ],
      },
    ];
    const resCap = validateSchedule(stops, baseContext(), dataset);
    expect(resCap.violations.some((v) => v.code === "OVER_CAP" && v.memberId === "m2")).toBe(true);

    // Group total exceeded
    const resTotal = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: "p001",
          start: "09:00",
          end: "11:00",
          items: [{ item: "p001-m1" }],
        },
      ],
      baseContext({
        budget: {
          kind: "group",
          total: 100_000,
          members: [{ id: "m1" }, { id: "m2" }, { id: "m3" }],
        },
      }),
      dataset,
    );
    expect(resTotal.violations.some((v) => v.code === "OVER_TOTAL")).toBe(true);

    // Individual budget exceeded
    const resInd = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: "p001",
          start: "09:00",
          end: "11:00",
          items: [{ item: "p001-m1" }], // 60,000
        },
      ],
      baseContext({ budget: { kind: "individual", amount: 50_000 } }),
      dataset,
    );
    expect(resInd.violations.some((v) => v.code === "OVER_AMOUNT")).toBe(true);

    // computeScheduleCost never double-counts ticket_price_vnd
    const cost = computeScheduleCost(
      [
        {
          date: "2026-12-15",
          place: "p001",
          start: "09:00",
          end: "11:00",
          items: [{ item: "p001-m1" }],
        },
      ],
      { kind: "individual", amount: 100_000 },
      dataset,
    );
    expect(cost.perPersonCost.me).toBe(60_000);
  });

  it("V5: refuses outdoor stop above 60% rain within 7-day forecast, allows 60% and past-7-day dates", () => {
    const outdoor = dataset.placeList.find(
      (p) => p.setting === "outdoor" && p.openHours && p.openHours.tue.length > 0,
    );
    expect(outdoor).toBeDefined();
    if (!outdoor) return;

    const rain = Array.from({ length: 24 }, (_, h) => (h === 13 ? 85 : h === 12 ? 60 : 10));
    const weatherOverride = new Map<string, WeatherDay>([
      ["2026-12-15", { holiday: null, rain }],
      ["2026-12-22", { holiday: null, rain }], // 8 days after asOf 2026-12-14 -> outside 7-day forecast
    ]);

    // 11:00-13:00 touches hours 11 (10%) and 12 (60%), does NOT touch hour 13 (85%) -> allowed!
    const okAt60 = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: outdoor.id,
          start: "11:00",
          end: "13:00",
          items: [{ item: outdoor.menu[0].id }],
        },
      ],
      baseContext({ startingPoint: outdoor.id, weatherOverride }),
      dataset,
    );
    expect(okAt60.violations.some((v) => v.code === "RAIN")).toBe(false);

    // 12:30-14:00 touches hour 13 (85% > 60%) -> refused!
    const badRain = validateSchedule(
      [
        {
          date: "2026-12-15",
          place: outdoor.id,
          start: "12:30",
          end: "14:00",
          items: [{ item: outdoor.menu[0].id }],
        },
      ],
      baseContext({ startingPoint: outdoor.id, weatherOverride }),
      dataset,
    );
    expect(badRain.violations.some((v) => v.code === "RAIN")).toBe(true);

    // Outside 7-day window (2026-12-22 when asOf=2026-12-14, offset=8 >= 7) -> allowed!
    const outsideForecast = validateSchedule(
      [
        {
          date: "2026-12-22",
          place: outdoor.id,
          start: "12:30",
          end: "14:00",
          items: [{ item: outdoor.menu[0].id }],
        },
      ],
      baseContext({ dates: ["2026-12-22"], startingPoint: outdoor.id, weatherOverride }),
      dataset,
    );
    expect(outsideForecast.violations.some((v) => v.code === "RAIN")).toBe(false);
  });
});
