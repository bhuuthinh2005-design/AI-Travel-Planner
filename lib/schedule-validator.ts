import {
  dayNumber,
  doesStopFitOpeningHours,
  formatMinutes,
  getTravelMinutes,
  isRealDate,
  parseTimeMinutes,
  weekdayOfDate,
  type Dataset,
  type WeatherDay,
} from "./dataset";

export interface ScheduleItemSelection {
  item: string;
  qty?: number;
  for?: string[];
}

export interface ScheduleStop {
  date: string; // YYYY-MM-DD
  place: string; // place id
  start: string; // HH:MM
  end: string; // HH:MM
  items: ScheduleItemSelection[];
}

export interface IndividualBudget {
  kind: "individual";
  amount: number;
}

export interface GroupBudgetMember {
  id: string;
  cap?: number | null;
}

export interface GroupBudget {
  kind: "group";
  total: number;
  members: GroupBudgetMember[];
}

export type PlanBudget = IndividualBudget | GroupBudget;

export interface ScheduleValidationContext {
  asOf: string; // YYYY-MM-DD
  dates: string[];
  hours: { from: string; to: string };
  startingPoint: string;
  budget: PlanBudget;
  /** Optional live weather overrides keyed by YYYY-MM-DD (used on deployment; CLI always uses dataset weather). */
  weatherOverride?: Map<string, WeatherDay>;
}

export type ScheduleViolationCode =
  | "SCHEMA"
  | "PLACE_NOT_FOUND"
  | "PLACE_NOT_CANDIDATE"
  | "ITEM_NOT_FOUND"
  | "NO_ITEM"
  | "OUTSIDE_REQUEST"
  | "CLOSED"
  | "TRAVEL_TIME"
  | "RAIN"
  | "OVER_AMOUNT"
  | "OVER_CAP"
  | "OVER_TOTAL"
  | "EMPTY_DAY";

export interface ScheduleViolation {
  code: ScheduleViolationCode;
  stopIndex: number | null; // 1-based stop number as listed, or null for plan-wide
  memberId?: string;
  date?: string;
  message: string;
}

export interface CostResult {
  perPersonCost: Record<string, number>;
  totalVnd: number;
  breakdown: Record<string, string[]>;
  costComplete: boolean;
}

export const RAIN_THRESHOLD_PERCENT = 60;
export const FORECAST_WINDOW_DAYS = 7;

export function getRequestMemberIds(budget: PlanBudget): string[] {
  if (budget.kind === "individual") return ["me"];
  return budget.members.map((m) => m.id);
}

export function getLowestGroupCap(budget: PlanBudget): number | null {
  if (budget.kind !== "group") return null;
  const caps = budget.members
    .map((m) => m.cap)
    .filter((c): c is number => typeof c === "number" && Number.isSafeInteger(c) && c >= 0);
  return caps.length > 0 ? Math.min(...caps) : null;
}

export function isDateInForecastWindow(asOf: string, date: string): boolean {
  const a = dayNumber(asOf);
  const d = dayNumber(date);
  if (a === null || d === null) return false;
  const offset = d - a;
  return offset >= 0 && offset < FORECAST_WINDOW_DAYS;
}

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return x !== null && typeof x === "object" && !Array.isArray(x);
}

function isNonEmptyString(x: unknown): x is string {
  return typeof x === "string" && x.length > 0;
}

/**
 * Validates the raw JSON shape of a stop list BEFORE the validator sees it.
 * Matches the schema checks in eval.mjs (stopProblems + checkPlan shape).
 */
export function validateStopsSchema(
  rawStops: unknown,
  allowedMemberIds?: Set<string>,
): { valid: true; stops: ScheduleStop[] } | { valid: false; violations: ScheduleViolation[] } {
  const violations: ScheduleViolation[] = [];
  if (!Array.isArray(rawStops)) {
    return {
      valid: false,
      violations: [{ code: "SCHEMA", stopIndex: null, message: '"stops" must be a list' }],
    };
  }

  rawStops.forEach((raw, idx) => {
    const stopNum = idx + 1;
    if (!isPlainObject(raw)) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: "a stop must be an object",
      });
      return;
    }
    if (!isRealDate(raw.date)) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: `"date" ${JSON.stringify(raw.date)} is not a real YYYY-MM-DD date`,
      });
    }
    if (!isNonEmptyString(raw.place)) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: '"place" must be a place id',
      });
    }
    const a = parseTimeMinutes(raw.start);
    const b = parseTimeMinutes(raw.end);
    if (a === null) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: `"start" ${JSON.stringify(raw.start)} is not HH:MM`,
      });
    }
    if (b === null) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: `"end" ${JSON.stringify(raw.end)} is not HH:MM`,
      });
    }
    if (a !== null && b !== null && a >= b) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: `"start" ${String(raw.start)} is not before "end" ${String(raw.end)}`,
      });
    }
    if (!Array.isArray(raw.items)) {
      violations.push({
        code: "SCHEMA",
        stopIndex: stopNum,
        message: '"items" must be a list ([] when nothing is chosen)',
      });
    } else {
      raw.items.forEach((itemRaw, itemIdx) => {
        const prefix = `items[${itemIdx}]`;
        if (!isPlainObject(itemRaw)) {
          violations.push({
            code: "SCHEMA",
            stopIndex: stopNum,
            message: `${prefix} must be an object`,
          });
          return;
        }
        if (!isNonEmptyString(itemRaw.item)) {
          violations.push({
            code: "SCHEMA",
            stopIndex: stopNum,
            message: `${prefix}: "item" must be a menu item id`,
          });
        }
        if (
          itemRaw.qty !== undefined &&
          !(Number.isSafeInteger(itemRaw.qty) && (itemRaw.qty as number) >= 1)
        ) {
          violations.push({
            code: "SCHEMA",
            stopIndex: stopNum,
            message: `${prefix}: "qty" ${JSON.stringify(itemRaw.qty)} must be a whole number >= 1`,
          });
        }
        if (itemRaw.for !== undefined) {
          if (
            !Array.isArray(itemRaw.for) ||
            itemRaw.for.length === 0 ||
            !itemRaw.for.every(isNonEmptyString)
          ) {
            violations.push({
              code: "SCHEMA",
              stopIndex: stopNum,
              message: `${prefix}: "for" must be a non-empty list of member ids`,
            });
          } else {
            if (new Set(itemRaw.for).size !== itemRaw.for.length) {
              violations.push({
                code: "SCHEMA",
                stopIndex: stopNum,
                message: `${prefix}: "for" lists a member twice`,
              });
            }
            if (allowedMemberIds) {
              for (const who of itemRaw.for) {
                if (!allowedMemberIds.has(who)) {
                  violations.push({
                    code: "SCHEMA",
                    stopIndex: stopNum,
                    message: `"for" names ${JSON.stringify(who)}, not a member of this request`,
                  });
                }
              }
            }
          }
        }
      });
    }
  });

  if (violations.length > 0) {
    return { valid: false, violations };
  }
  return { valid: true, stops: rawStops as ScheduleStop[] };
}

/**
 * Plain-code money computation (never delegated to the model).
 * Exact parity with eval.mjs: integer VND per member, ticketPrice (0 in shared data) + chosen menu items.
 */
export function computeScheduleCost(
  stops: ScheduleStop[],
  budget: PlanBudget,
  dataset: Dataset,
): CostResult {
  const memberIds = getRequestMemberIds(budget);
  const perPersonCost: Record<string, number> = {};
  const breakdown: Record<string, string[]> = {};
  for (const id of memberIds) {
    perPersonCost[id] = 0;
    breakdown[id] = [];
  }

  let costComplete = true;
  const indexed = stops
    .map((s, i) => ({
      stop: s,
      n: i + 1,
      a: parseTimeMinutes(s.start) ?? 0,
      day: dayNumber(s.date) ?? 0,
    }))
    .sort((x, y) => x.day - y.day || x.a - y.a || x.n - y.n);

  for (const { stop, n } of indexed) {
    const place = dataset.places.get(stop.place);
    if (!place || place.ticketPrice === null) {
      costComplete = false;
      continue;
    }
    if (place.ticketPrice > 0) {
      for (const id of memberIds) {
        perPersonCost[id] += place.ticketPrice;
        breakdown[id].push(`stop ${n} ticket ${place.ticketPrice} VND`);
      }
    }
    for (const sel of stop.items) {
      const item = dataset.items.get(sel.item);
      if (!item || item.placeId !== stop.place) {
        costComplete = false;
        continue;
      }
      const who = sel.for ?? memberIds;
      const qty = sel.qty ?? 1;
      const amount = item.priceVnd * qty;
      for (const id of who) {
        if (Object.hasOwn(perPersonCost, id)) {
          perPersonCost[id] += amount;
          breakdown[id].push(`stop ${n} ${item.id} ${amount} VND`);
        }
      }
    }
  }

  const totalVnd = Object.values(perPersonCost).reduce((a, b) => a + b, 0);
  return { perPersonCost, totalVnd, breakdown, costComplete };
}

/**
 * Full backend validator implementing all five checks from brief section 3 and eval.mjs.
 * Always validates the schema before running the rules.
 */
export function validateSchedule(
  rawStops: unknown,
  ctx: ScheduleValidationContext,
  dataset: Dataset,
): { violations: ScheduleViolation[]; cost: CostResult | null } {
  const memberIds = getRequestMemberIds(ctx.budget);
  const memberSet = new Set(memberIds);

  const schemaResult = validateStopsSchema(rawStops, memberSet);
  if (!schemaResult.valid) {
    return { violations: schemaResult.violations, cost: null };
  }
  const stopsInput = schemaResult.stops;
  const fromMin = parseTimeMinutes(ctx.hours.from);
  const toMin = parseTimeMinutes(ctx.hours.to);
  if (fromMin === null || toMin === null || fromMin >= toMin) {
    return {
      violations: [
        {
          code: "SCHEMA",
          stopIndex: null,
          message: `Invalid requested hours ${ctx.hours.from}-${ctx.hours.to}`,
        },
      ],
      cost: null,
    };
  }

  const violations: ScheduleViolation[] = [];
  const sortedStops = stopsInput
    .map((s, i) => ({
      stop: s,
      n: i + 1,
      a: parseTimeMinutes(s.start) as number,
      b: parseTimeMinutes(s.end) as number,
      place: dataset.places.get(s.place),
    }))
    .sort(
      (x, y) =>
        (dayNumber(x.stop.date) as number) - (dayNumber(y.stop.date) as number) ||
        x.a - y.a ||
        x.n - y.n,
    );

  // Rule V1, V2, V5 + item checks
  for (const s of sortedStops) {
    const { stop, n, a, b, place } = s;
    const label = `${stop.place}${place ? ` ${place.name}` : ""}, ${stop.date} ${stop.start}-${stop.end}`;

    if (!ctx.dates.includes(stop.date)) {
      violations.push({
        code: "OUTSIDE_REQUEST",
        stopIndex: n,
        message: `(${label}) ${stop.date} is not one of the requested dates ${ctx.dates.join(", ")}`,
      });
    } else if (a < fromMin || b > toMin) {
      violations.push({
        code: "OUTSIDE_REQUEST",
        stopIndex: n,
        message: `(${label}) the requested hours are ${ctx.hours.from}-${ctx.hours.to}`,
      });
    }

    if (!place) {
      violations.push({
        code: "PLACE_NOT_FOUND",
        stopIndex: n,
        message: `(${label}) no place with id ${JSON.stringify(stop.place)} in places.json`,
      });
      continue;
    }

    if (place.notCandidateReason) {
      violations.push({
        code: "PLACE_NOT_CANDIDATE",
        stopIndex: n,
        message: `(${label}) this place cannot be a candidate: ${place.notCandidateReason}`,
      });
    }

    if (place.openHours) {
      const day = weekdayOfDate(stop.date);
      if (!doesStopFitOpeningHours(place, day, a, b)) {
        const periods = place.openHours[day];
        const openText = periods
          .map(([o, c]) => `${formatMinutes(o)}-${formatMinutes(c)}`)
          .join(", ");
        violations.push({
          code: "CLOSED",
          stopIndex: n,
          message: periods.length
            ? `(${label}) open ${openText} on ${day}, and the stop does not fit inside one of those periods`
            : `(${label}) closed on ${day}`,
        });
      }
    }

    if (place.setting === "outdoor" && isDateInForecastWindow(ctx.asOf, stop.date)) {
      const weatherDay = ctx.weatherOverride?.get(stop.date) ?? dataset.weather.get(stop.date);
      const rain = weatherDay?.rain;
      if (rain) {
        const wet: string[] = [];
        for (let h = Math.floor(a / 60); h < Math.ceil(b / 60); h++) {
          const chance = rain[h];
          if (chance !== null && chance !== undefined && chance > RAIN_THRESHOLD_PERCENT) {
            wet.push(`${h}:00 ${chance}%`);
          }
        }
        if (wet.length > 0) {
          violations.push({
            code: "RAIN",
            stopIndex: n,
            message: `(${label}) outdoor stop with chance of rain above ${RAIN_THRESHOLD_PERCENT}%: ${wet.join(", ")}`,
          });
        }
      }
    }

    const chose = new Set<string>();
    for (const sel of stop.items) {
      const who = sel.for ?? memberIds;
      for (const id of who) chose.add(id);
      const item = dataset.items.get(sel.item);
      if (!item) {
        violations.push({
          code: "ITEM_NOT_FOUND",
          stopIndex: n,
          message: `(${label}) no menu item with id ${JSON.stringify(sel.item)}`,
        });
        continue;
      }
      if (item.placeId !== stop.place) {
        violations.push({
          code: "ITEM_NOT_FOUND",
          stopIndex: n,
          message: `(${label}) menu item ${sel.item} belongs to ${item.placeId}, not to ${stop.place}`,
        });
      }
    }

    if (!place.notCandidateReason && place.ticketPrice === 0) {
      for (const id of memberIds) {
        if (!chose.has(id)) {
          violations.push({
            code: "NO_ITEM",
            stopIndex: n,
            memberId: id,
            message: `(${label}) member ${id} chooses nothing at a place with no separate ticket`,
          });
        }
      }
    }
  }

  // Rule V3: Travel time from startingPoint at hours.from and between consecutive stops per day
  const datesInStops = new Set(sortedStops.map((s) => s.stop.date));
  for (const date of datesInStops) {
    let prevNode: string | null = ctx.startingPoint;
    let prevEnd = fromMin;
    let prevLabel = `the starting point ${ctx.startingPoint}`;
    let first = true;
    for (const s of sortedStops.filter((x) => x.stop.date === date)) {
      const { stop, n, a, b, place } = s;
      if (!place) {
        prevNode = null;
        first = false;
        continue;
      }
      if (prevNode !== null && !(first && a < fromMin)) {
        const needed = getTravelMinutes(dataset, prevNode, stop.place);
        const gap = a - prevEnd;
        const label = `${stop.place} ${place.name}, ${stop.date} ${stop.start}-${stop.end}`;
        if (needed === null) {
          violations.push({
            code: "TRAVEL_TIME",
            stopIndex: n,
            message: `(${label}) no travel time from ${prevLabel} to ${stop.place}`,
          });
        } else if (gap < 0) {
          violations.push({
            code: "TRAVEL_TIME",
            stopIndex: n,
            message: `(${label}) starts ${-gap} min before ${prevLabel} ends`,
          });
        } else if (needed > gap) {
          violations.push({
            code: "TRAVEL_TIME",
            stopIndex: n,
            message: `(${label}) ${needed} min by motorbike from ${prevLabel}, but the gap is ${gap} min`,
          });
        }
      }
      prevNode = stop.place;
      prevEnd = b;
      prevLabel = `stop ${n} (${stop.place})`;
      first = false;
    }
  }

  // Empty day check
  for (const date of ctx.dates) {
    const count = sortedStops.filter((s) => s.stop.date === date).length;
    if (count < 1) {
      violations.push({
        code: "EMPTY_DAY",
        stopIndex: null,
        date,
        message: `0 stop(s) on ${date}, at least 1 needed`,
      });
    }
  }

  // Rule V4: Spending — exact parity with eval.mjs (lowest cap binds all members in a group)
  const cost = computeScheduleCost(stopsInput, ctx.budget, dataset);
  if (ctx.budget.kind === "individual") {
    const spent = cost.perPersonCost.me ?? 0;
    if (spent > ctx.budget.amount) {
      violations.push({
        code: "OVER_AMOUNT",
        stopIndex: null,
        memberId: "me",
        message: `member me spends ${spent} VND, over the individual amount ${ctx.budget.amount} VND`,
      });
    }
  } else {
    const lowestCap = getLowestGroupCap(ctx.budget);
    if (lowestCap !== null) {
      for (const m of ctx.budget.members) {
        const spent = cost.perPersonCost[m.id] ?? 0;
        if (spent > lowestCap) {
          violations.push({
            code: "OVER_CAP",
            stopIndex: null,
            memberId: m.id,
            message: `member ${m.id} spends ${spent} VND, over the lowest cap in the group (${lowestCap} VND)`,
          });
        }
      }
    }
    if (cost.totalVnd > ctx.budget.total) {
      violations.push({
        code: "OVER_TOTAL",
        stopIndex: null,
        message: `the group spends ${cost.totalVnd} VND, over the group total ${ctx.budget.total} VND`,
      });
    }
  }

  return { violations, cost };
}
