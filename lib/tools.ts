import {
  formatMinutes,
  getTravelMinutes,
  isCandidatePlace,
  isRealDate,
  parseTimeMinutes,
  type Dataset,
  type DayKey,
  type WeatherDay,
} from "./dataset";
import {
  computeScheduleCost,
  validateSchedule,
  validateStopsSchema,
  type ScheduleStop,
  type ScheduleValidationContext,
} from "./schedule-validator";
import { searchPlaces } from "./search";
import { resolveWeatherDay } from "./weather";

export type ToolName =
  | "get_profile"
  | "search_places"
  | "get_menu"
  | "get_travel_time"
  | "get_weather"
  | "compute_cost"
  | "validate_plan";

export const SEVEN_TOOLS: readonly ToolName[] = [
  "get_profile",
  "search_places",
  "get_menu",
  "get_travel_time",
  "get_weather",
  "compute_cost",
  "validate_plan",
];

/**
 * Authenticated session context passed to every tool.
 * Identity and group membership ALWAYS come from here — never from model arguments.
 */
export interface ToolSessionContext {
  /** Primary authenticated member id (from session cookie / bearer token, or CLI request). */
  sessionMemberId: string;
  /** Group id from session (null for individual trips). */
  sessionGroupId: string | null;
  /** Anonymized member interests (no names or email addresses!). */
  memberInterests: Record<string, string[]>;
  /** Visited place ids per authorized session member. */
  visitedPlaceIds: Record<string, string[]>;
  /** Schedule context used by compute_cost and validate_plan. */
  scheduleContext: ScheduleValidationContext;
  /** False in CLI/eval mode (reads data/weather.json only); true on live deployment. */
  useLiveWeather: boolean;
  weatherOverride?: Map<string, WeatherDay>;
  /** Known user display names / emails to strip if echoed inside free-text interests. */
  redactedStrings?: string[];
}

const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE_RE = /\b(?:\+84|0)\d{8,10}\b/g;

export function redactPiiText(text: string, extraSecrets: readonly string[] = []): string {
  let out = text.replace(EMAIL_RE, "[redacted-email]").replace(PHONE_RE, "[redacted-phone]");
  for (const s of extraSecrets) {
    const trimmed = s.trim();
    if (trimmed.length >= 3) {
      const escaped = trimmed.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      out = out.replace(new RegExp(escaped, "gi"), "[redacted-name]");
    }
  }
  return out;
}

export interface ToolExecutionResult {
  ok: boolean;
  error?: string;
  data?: unknown;
}

const isObj = (x: unknown): x is Record<string, unknown> =>
  x !== null && typeof x === "object" && !Array.isArray(x);
const isNonEmptyStr = (x: unknown): x is string => typeof x === "string" && x.length > 0;
const isIntInRange = (lo: number, hi: number) => (x: unknown) =>
  typeof x === "number" && Number.isInteger(x) && x >= lo && x <= hi;

interface ArgSpec {
  required: Record<string, (v: unknown) => boolean>;
  optional: Record<string, (v: unknown) => boolean>;
}

const TOOL_SPECS: Record<ToolName, ArgSpec> = {
  get_profile: {
    required: { member: isNonEmptyStr },
    optional: {},
  },
  search_places: {
    required: {},
    optional: {
      type: isNonEmptyStr,
      district: isNonEmptyStr,
      setting: (x) => x === "indoor" || x === "outdoor",
      date: isRealDate,
      time: (x) => parseTimeMinutes(x) !== null,
      priceLevel: isIntInRange(1, 4),
    },
  },
  get_menu: {
    required: { place: isNonEmptyStr },
    optional: {},
  },
  get_travel_time: {
    required: { from: isNonEmptyStr, to: isNonEmptyStr },
    optional: {},
  },
  get_weather: {
    required: { date: isRealDate },
    optional: { hour: isIntInRange(0, 23) },
  },
  compute_cost: {
    required: { stops: (x) => validateStopsSchema(x).valid },
    optional: {},
  },
  validate_plan: {
    required: { stops: (x) => validateStopsSchema(x).valid },
    optional: {},
  },
};

export function validateToolCallArgs(tool: string, args: unknown): string | null {
  if (!Object.hasOwn(TOOL_SPECS, tool)) {
    return `Unknown tool ${JSON.stringify(tool)}`;
  }
  if (!isObj(args)) {
    return `${tool}: "args" must be a JSON object`;
  }
  const spec = TOOL_SPECS[tool as ToolName];
  for (const key of Object.keys(spec.required)) {
    if (!Object.hasOwn(args, key)) {
      return `${tool}: missing required argument "${key}"`;
    }
  }
  for (const [key, value] of Object.entries(args)) {
    const check = Object.hasOwn(spec.required, key)
      ? spec.required[key]
      : Object.hasOwn(spec.optional, key)
        ? spec.optional[key]
        : null;
    if (!check) {
      return `${tool}: unknown argument "${key}"`;
    }
    if (!check(value)) {
      return `${tool}: invalid value for argument "${key}"`;
    }
  }
  return null;
}

function formatOpenHoursForTool(
  openHours: Record<DayKey, [number, number][]> | null,
): Record<DayKey, [string, string][]> | null {
  if (!openHours) return null;
  const out = {} as Record<DayKey, [string, string][]>;
  for (const day of ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const) {
    out[day] = openHours[day].map(([o, c]) => [formatMinutes(o), formatMinutes(c)]);
  }
  return out;
}

/**
 * Executes one of the seven JSON tools.
 * Strictly validates arguments and derives user/group identity exclusively from `session`.
 */
export async function executeTool(
  tool: string,
  args: unknown,
  session: ToolSessionContext,
  dataset: Dataset,
): Promise<ToolExecutionResult> {
  const argErr = validateToolCallArgs(tool, args);
  if (argErr) {
    return { ok: false, error: argErr };
  }
  const typedArgs = args as Record<string, unknown>;

  switch (tool as ToolName) {
    case "get_profile": {
      // Security rule (Criterion 2): NEVER look up an arbitrary user from args.member.
      // Return ONLY profiles belonging to the authenticated session user / session group,
      // containing only anonymized member ids, interests, and visited places (never names or emails).
      const allowedIds = Object.keys(session.memberInterests);
      const profiles = allowedIds.map((id) => ({
        memberId: id,
        interests: (session.memberInterests[id] ?? []).map((item) =>
          redactPiiText(item, session.redactedStrings),
        ),
        visitedPlaces: session.visitedPlaceIds[id] ?? [],
      }));
      return {
        ok: true,
        data: {
          sessionMemberId: session.sessionMemberId,
          sessionGroupId: session.sessionGroupId,
          profiles,
        },
      };
    }

    case "search_places": {
      // Rule P4: candidatesOnly is ALWAYS true for the agent.
      const matched = searchPlaces(dataset, {
        type: typedArgs.type as string | undefined,
        district: typedArgs.district as string | undefined,
        setting: typedArgs.setting as "indoor" | "outdoor" | undefined,
        date: typedArgs.date as string | undefined,
        time: typedArgs.time as string | undefined,
        priceLevel: typedArgs.priceLevel as number | undefined,
        candidatesOnly: true,
      });
      return {
        ok: true,
        data: {
          count: matched.length,
          places: matched.map((p) => ({
            id: p.id,
            name: p.name,
            type: p.type,
            district: p.district,
            setting: p.setting,
            priceLevel: p.priceLevel,
            typicalDurationMin: p.typicalDurationMin,
            interests: p.interests,
            openingHours: formatOpenHoursForTool(p.openHours),
          })),
        },
      };
    }

    case "get_menu": {
      const placeId = typedArgs.place as string;
      const place = dataset.places.get(placeId);
      if (!place || !isCandidatePlace(place)) {
        return {
          ok: false,
          error: `Place ${placeId} does not exist or is not an eligible candidate.`,
        };
      }
      return {
        ok: true,
        data: {
          placeId: place.id,
          placeName: place.name,
          items: place.menu.map((m) => ({
            item_id: m.id,
            name: m.name,
            kind: m.kind,
            price_vnd: m.priceVnd,
          })),
        },
      };
    }

    case "get_travel_time": {
      const from = typedArgs.from as string;
      const to = typedArgs.to as string;
      const mins = getTravelMinutes(dataset, from, to);
      if (mins === null) {
        return {
          ok: false,
          error: `No motorbike travel time from ${from} to ${to}.`,
        };
      }
      return {
        ok: true,
        data: { from, to, minutes: mins, mode: "motorbike" },
      };
    }

    case "get_weather": {
      const date = typedArgs.date as string;
      const hour = typedArgs.hour as number | undefined;
      const day = await resolveWeatherDay(
        date,
        dataset,
        session.useLiveWeather,
        session.weatherOverride,
      );
      if (!day) {
        return {
          ok: true,
          data: { date, forecastAvailable: false, holiday: null, rain: null },
        };
      }
      if (hour !== undefined) {
        return {
          ok: true,
          data: {
            date,
            hour,
            forecastAvailable: true,
            holiday: day.holiday,
            rainPercent: day.rain[hour] ?? null,
          },
        };
      }
      return {
        ok: true,
        data: {
          date,
          forecastAvailable: true,
          holiday: day.holiday,
          rain: day.rain,
        },
      };
    }

    case "compute_cost": {
      const stops = typedArgs.stops as ScheduleStop[];
      const cost = computeScheduleCost(stops, session.scheduleContext.budget, dataset);
      return {
        ok: true,
        data: {
          perPersonCost: cost.perPersonCost,
          totalVnd: cost.totalVnd,
          costComplete: cost.costComplete,
        },
      };
    }

    case "validate_plan": {
      const stops = typedArgs.stops as ScheduleStop[];
      const result = validateSchedule(
        stops,
        { ...session.scheduleContext, weatherOverride: session.weatherOverride },
        dataset,
      );
      return {
        ok: true,
        data: {
          valid: result.violations.length === 0,
          violations: result.violations,
          perPersonCost: result.cost?.perPersonCost ?? null,
          totalVnd: result.cost?.totalVnd ?? null,
        },
      };
    }
  }
}
