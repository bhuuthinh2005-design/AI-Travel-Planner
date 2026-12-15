import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

export type DayKey = "sun" | "mon" | "tue" | "wed" | "thu" | "fri" | "sat";
export const WEEKDAYS: readonly DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const SHARED_DAYS: readonly DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

export interface MenuItem {
  id: string;
  placeId: string;
  name: string;
  kind: string;
  priceVnd: number;
}

export interface PlaceSource {
  url: string;
  covers?: string[];
}

export interface SharedPlace {
  id: string;
  name: string;
  nameEn: string | null;
  type: string;
  categoryVi: string;
  district: string;
  address: string;
  lat: number | null;
  lon: number | null;
  description: string;
  setting: "indoor" | "outdoor";
  /** 0 in product owners' shared format (entry ticket is a menu item); per-person ticket in fixture format. */
  ticketPrice: number | null;
  /** Informational entry price from shared data for display only — never added on top of menu items. */
  entryPriceVnd: number | null;
  priceLevel: number | null;
  typicalDurationMin: number;
  /** Merged opening intervals in minutes [open, close] per weekday. Null if unknown. */
  openHours: Record<DayKey, [number, number][]> | null;
  openingHoursNote: string | null;
  interests: string[];
  images: string[];
  sources: PlaceSource[];
  checkedOn: string;
  menu: MenuItem[];
  /** Non-empty explanation if this place cannot be offered as a candidate to the agent (Rule P4). */
  notCandidateReason: string | null;
}

export interface WeatherDay {
  holiday: string | null;
  rain: (number | null)[];
}

export interface Dataset {
  root: string;
  name: string;
  version: string;
  fictional: boolean;
  sharedFormat: boolean;
  places: Map<string, SharedPlace>;
  placeList: SharedPlace[];
  items: Map<string, MenuItem>;
  travel: Map<string, Map<string, number | null>>;
  weather: Map<string, WeatherDay>;
}

export function dayNumber(s: string): number | null {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const ms = Date.parse(`${s}T00:00:00Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== s) return null;
  return ms / 86_400_000;
}

export function isRealDate(s: unknown): s is string {
  return typeof s === "string" && dayNumber(s) !== null;
}

export function weekdayOfDate(date: string): DayKey {
  return WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
}

export function parseTimeMinutes(s: unknown): number | null {
  if (typeof s !== "string") return null;
  if (s === "24:00") return 1440;
  const m = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(s);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

export function formatMinutes(n: number): string {
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
}

function parseExtendedMinutes(s: unknown): number | null {
  if (typeof s !== "string") return null;
  const m = /^(\d\d):([0-5]\d)$/.exec(s);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return v <= 2880 ? v : null;
}

function mergeIntervals(intervals: [number, number][]): [number, number][] {
  const sorted = [...intervals].sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const iv of sorted) {
    const last = merged.at(-1);
    if (last && iv[0] <= last[1]) {
      last[1] = Math.max(last[1], iv[1]);
    } else {
      merged.push([iv[0], iv[1]]);
    }
  }
  return merged;
}

export function parseOpeningHours(
  raw: unknown,
  allowPastMidnight: boolean,
): Record<DayKey, [number, number][]> | null {
  if (raw === null || raw === undefined || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  const acc: Record<DayKey, [number, number][]> = {
    sun: [],
    mon: [],
    tue: [],
    wed: [],
    thu: [],
    fri: [],
    sat: [],
  };
  const order = allowPastMidnight ? SHARED_DAYS : WEEKDAYS;
  for (let i = 0; i < order.length; i++) {
    const day = order[i];
    const list = obj[day];
    if (!Array.isArray(list)) return null;
    for (const iv of list) {
      if (!Array.isArray(iv) || iv.length !== 2) return null;
      const o = allowPastMidnight ? parseExtendedMinutes(iv[0]) : parseTimeMinutes(iv[0]);
      const c = allowPastMidnight ? parseExtendedMinutes(iv[1]) : parseTimeMinutes(iv[1]);
      if (o === null || c === null || o >= c || o >= 1440) return null;
      acc[day].push([o, c >= 1440 ? 1440 : c]);
      if (allowPastMidnight && c > 1440) {
        const nextDay = SHARED_DAYS[(i + 1) % 7];
        acc[nextDay].push([0, c >= 2880 ? 1440 : c - 1440]);
      }
    }
  }
  for (const d of WEEKDAYS) {
    acc[d] = mergeIntervals(acc[d]);
  }
  return acc;
}

export function isPlaceOpenAt(place: SharedPlace, day: DayKey, timeMinutes: number): boolean {
  if (!place.openHours) return false;
  return place.openHours[day].some(([open, close]) => open <= timeMinutes && timeMinutes < close);
}

export function doesStopFitOpeningHours(
  place: SharedPlace,
  day: DayKey,
  startMin: number,
  endMin: number,
): boolean {
  if (!place.openHours) return false;
  return place.openHours[day].some(([open, close]) => open <= startMin && endMin <= close);
}

export function computeNotCandidateReason(
  openHours: Record<DayKey, [number, number][]> | null,
  ticketPrice: number | null,
  menuCount: number,
): string | null {
  const reasons: string[] = [];
  if (!openHours) reasons.push("opening hours unknown");
  if (ticketPrice === null) reasons.push("ticket price unknown");
  if (menuCount === 0) reasons.push("no menu");
  return reasons.length > 0 ? reasons.join(", ") : null;
}

function readJson(filePath: string): unknown {
  const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  return JSON.parse(raw) as unknown;
}

export function loadDataset(dir: string): Dataset {
  const root = resolve(dir);
  const sharedFormat = existsSync(join(root, "menu_items.json"));

  const places = new Map<string, SharedPlace>();
  const items = new Map<string, MenuItem>();
  const travel = new Map<string, Map<string, number | null>>();
  const weather = new Map<string, WeatherDay>();

  let name = "AI Travel Planner shared data (product owners, commit 50d277c)";
  let version = "50d277c (2026-12-09)";
  let fictional = false;

  if (existsSync(join(root, "dataset.json"))) {
    const meta = readJson(join(root, "dataset.json")) as {
      name?: string;
      fictional?: boolean;
      version?: string;
    };
    if (meta.name) name = meta.name;
    if (typeof meta.fictional === "boolean") fictional = meta.fictional;
    if (meta.version) version = meta.version;
  }

  const rawPlaces = readJson(join(root, "places.json")) as Record<string, unknown>[];
  for (const p of rawPlaces) {
    if (sharedFormat) {
      const openHours = parseOpeningHours(p.opening_hours, true);
      const rawImages = Array.isArray(p.images) ? p.images : [];
      const images = rawImages
        .map((img) => {
          if (typeof img === "string") return img;
          if (img && typeof img === "object" && "url" in img && typeof img.url === "string") {
            return img.url;
          }
          return null;
        })
        .filter((u): u is string => u !== null);
      const sources = Array.isArray(p.sources)
        ? (p.sources as Record<string, unknown>[])
            .filter((s) => typeof s.url === "string")
            .map((s) => ({
              url: s.url as string,
              covers: Array.isArray(s.covers) ? (s.covers as string[]) : undefined,
            }))
        : [];
      const place: SharedPlace = {
        id: String(p.id),
        name: String(p.name),
        nameEn: typeof p.name_en === "string" ? p.name_en : null,
        type: String(p.category),
        categoryVi: typeof p.category_vi === "string" ? p.category_vi : String(p.category),
        district: String(p.district),
        address: typeof p.address === "string" ? p.address : "",
        lat: typeof p.lat === "number" ? p.lat : null,
        lon: typeof p.lon === "number" ? p.lon : null,
        description: typeof p.description === "string" ? p.description : "",
        setting: p.indoor_outdoor === "outdoor" ? "outdoor" : "indoor",
        // In product owners' shared data, entry tickets are menu items; ticketPrice is 0 to avoid double-counting.
        ticketPrice: p.ticket_price_vnd === null ? null : 0,
        entryPriceVnd: typeof p.ticket_price_vnd === "number" ? p.ticket_price_vnd : null,
        priceLevel: typeof p.price_level === "number" ? p.price_level : null,
        typicalDurationMin:
          typeof p.typical_duration_min === "number" ? p.typical_duration_min : 90,
        openHours,
        openingHoursNote: typeof p.opening_hours_note === "string" ? p.opening_hours_note : null,
        interests: Array.isArray(p.interests) ? (p.interests as string[]) : [],
        images,
        sources,
        checkedOn: typeof p.checked_at === "string" ? p.checked_at : "",
        menu: [],
        notCandidateReason: null,
      };
      places.set(place.id, place);
    } else {
      const openHours = parseOpeningHours(p.hours, false);
      const ticketPrice =
        p.ticketPrice === null || p.ticketPrice === undefined ? null : Number(p.ticketPrice);
      const place: SharedPlace = {
        id: String(p.id),
        name: String(p.name),
        nameEn: null,
        type: String(p.type),
        categoryVi: String(p.type),
        district: String(p.district),
        address: typeof p.address === "string" ? p.address : "",
        lat: typeof p.lat === "number" ? p.lat : null,
        lon: typeof p.lon === "number" ? p.lon : null,
        description: typeof p.description === "string" ? p.description : "",
        setting: p.setting === "outdoor" ? "outdoor" : "indoor",
        ticketPrice,
        entryPriceVnd: ticketPrice,
        priceLevel: typeof p.priceLevel === "number" ? p.priceLevel : null,
        typicalDurationMin: 90,
        openHours,
        openingHoursNote: null,
        interests: Array.isArray(p.interests) ? (p.interests as string[]) : [],
        images: [],
        sources: typeof p.source === "string" ? [{ url: p.source }] : [],
        checkedOn: typeof p.checkedOn === "string" ? p.checkedOn : "",
        menu: [],
        notCandidateReason: null,
      };
      places.set(place.id, place);
    }
  }

  const menuFile = sharedFormat ? "menu_items.json" : "menu.json";
  const rawMenu = readJson(join(root, menuFile)) as Record<string, unknown>[];
  for (const m of rawMenu) {
    const item: MenuItem = sharedFormat
      ? {
          id: String(m.item_id),
          placeId: String(m.place_id),
          name: String(m.name),
          kind: String(m.kind ?? "food"),
          priceVnd: Number(m.price_vnd),
        }
      : {
          id: String(m.id),
          placeId: String(m.place),
          name: String(m.name),
          kind: String(m.kind ?? "food"),
          priceVnd: Number(m.price),
        };
    items.set(item.id, item);
    const place = places.get(item.placeId);
    if (place) {
      place.menu.push(item);
    }
  }

  for (const place of places.values()) {
    place.notCandidateReason = computeNotCandidateReason(
      place.openHours,
      place.ticketPrice,
      place.menu.length,
    );
  }

  const travelFile = sharedFormat ? "travel_time_matrix.json" : "travel.json";
  const rawTravel = readJson(join(root, travelFile)) as {
    place_ids?: string[];
    nodes?: string[];
    minutes: (number | null)[][];
  };
  const nodes = sharedFormat ? (rawTravel.place_ids ?? []) : (rawTravel.nodes ?? []);
  nodes.forEach((from, r) => {
    const row = rawTravel.minutes[r] ?? [];
    const map = new Map<string, number | null>();
    nodes.forEach((to, c) => {
      map.set(to, row[c] ?? null);
    });
    travel.set(from, map);
  });

  const weatherPath = join(root, "weather.json");
  if (existsSync(weatherPath)) {
    const rawWeather = readJson(weatherPath) as { days?: Record<string, WeatherDay> };
    for (const [date, day] of Object.entries(rawWeather.days ?? {})) {
      weather.set(date, day);
    }
  }

  return {
    root,
    name,
    version,
    fictional,
    sharedFormat,
    places,
    placeList: [...places.values()],
    items,
    travel,
    weather,
  };
}

let cachedDefaultDataset: Dataset | null = null;

export function getDefaultDataset(): Dataset {
  if (!cachedDefaultDataset) {
    cachedDefaultDataset = loadDataset(join(process.cwd(), "data"));
  }
  return cachedDefaultDataset;
}

export function getTravelMinutes(ds: Dataset, fromId: string, toId: string): number | null {
  const v = ds.travel.get(fromId)?.get(toId);
  return v === undefined ? null : v;
}

export function isCandidatePlace(place: SharedPlace): boolean {
  return place.notCandidateReason === null;
}
