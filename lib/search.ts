import {
  isCandidatePlace,
  isPlaceOpenAt,
  isRealDate,
  parseTimeMinutes,
  weekdayOfDate,
  WEEKDAYS,
  type Dataset,
  type DayKey,
  type SharedPlace,
} from "./dataset";

export interface PlaceSearchFilter {
  q?: string;
  type?: string;
  district?: string;
  setting?: "indoor" | "outdoor";
  date?: string; // YYYY-MM-DD
  weekday?: DayKey;
  time?: string; // HH:MM
  priceLevel?: number;
  /** When true (always true for the agent), excludes places missing hours, ticket price, or menu (Rule P4). */
  candidatesOnly?: boolean;
  limit?: number;
}

export interface PlaceSummary {
  id: string;
  name: string;
  nameEn: string | null;
  type: string;
  categoryVi: string;
  district: string;
  address: string;
  setting: "indoor" | "outdoor";
  entryPriceVnd: number | null;
  priceLevel: number | null;
  typicalDurationMin: number;
  interests: string[];
  openHours: SharedPlace["openHours"];
  openingHoursNote: string | null;
  menuCount: number;
  isCandidate: boolean;
}

export function toPlaceSummary(p: SharedPlace): PlaceSummary {
  return {
    id: p.id,
    name: p.name,
    nameEn: p.nameEn,
    type: p.type,
    categoryVi: p.categoryVi,
    district: p.district,
    address: p.address,
    setting: p.setting,
    entryPriceVnd: p.entryPriceVnd,
    priceLevel: p.priceLevel,
    typicalDurationMin: p.typicalDurationMin,
    interests: p.interests,
    openHours: p.openHours,
    openingHoursNote: p.openingHoursNote,
    menuCount: p.menu.length,
    isCandidate: isCandidatePlace(p),
  };
}

export function searchPlaces(dataset: Dataset, filter: PlaceSearchFilter = {}): SharedPlace[] {
  const q = filter.q?.trim().toLowerCase();
  const type = filter.type?.trim().toLowerCase();
  const district = filter.district?.trim().toLowerCase();
  const setting = filter.setting;

  let targetDay: DayKey | null = null;
  if (filter.date && isRealDate(filter.date)) {
    targetDay = weekdayOfDate(filter.date);
  } else if (filter.weekday && (WEEKDAYS as readonly string[]).includes(filter.weekday)) {
    targetDay = filter.weekday;
  }
  const targetTimeMin = filter.time ? parseTimeMinutes(filter.time) : null;

  const matched = dataset.placeList.filter((place) => {
    if (filter.candidatesOnly && !isCandidatePlace(place)) return false;
    if (type && place.type.toLowerCase() !== type) return false;
    if (district && place.district.toLowerCase() !== district) return false;
    if (setting && place.setting !== setting) return false;
    if (
      filter.priceLevel !== undefined &&
      Number.isInteger(filter.priceLevel) &&
      place.priceLevel !== filter.priceLevel
    ) {
      return false;
    }
    if (targetDay && targetTimeMin !== null) {
      if (!isPlaceOpenAt(place, targetDay, targetTimeMin)) return false;
    } else if (targetDay) {
      if (!place.openHours || place.openHours[targetDay].length === 0) return false;
    }
    if (q) {
      const haystack = [
        place.name,
        place.nameEn ?? "",
        place.district,
        place.address,
        place.description,
        place.categoryVi,
        ...place.interests,
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(q)) return false;
    }
    return true;
  });

  if (filter.limit !== undefined && filter.limit > 0) {
    return matched.slice(0, filter.limit);
  }
  return matched;
}

export function getPlaceFilterOptions(dataset: Dataset): {
  types: string[];
  districts: string[];
  priceLevels: number[];
} {
  const types = new Set<string>();
  const districts = new Set<string>();
  const priceLevels = new Set<number>();
  for (const p of dataset.placeList) {
    types.add(p.type);
    districts.add(p.district);
    if (p.priceLevel !== null) priceLevels.add(p.priceLevel);
  }
  return {
    types: [...types].sort(),
    districts: [...districts].sort(),
    priceLevels: [...priceLevels].sort((a, b) => a - b),
  };
}
