import {
  getDefaultDataset,
  isRealDate,
  parseTimeMinutes,
  WEEKDAYS,
  type DayKey,
} from "../../../lib/dataset";
import { problem } from "../../../lib/problem";
import { getPlaceFilterOptions, searchPlaces, toPlaceSummary } from "../../../lib/search";

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const q = url.searchParams.get("q") ?? undefined;
  const type = url.searchParams.get("type") ?? undefined;
  const district = url.searchParams.get("district") ?? undefined;
  const settingParam = url.searchParams.get("setting");
  const dateParam = url.searchParams.get("date");
  const weekdayParam = url.searchParams.get("weekday");
  const timeParam = url.searchParams.get("time");
  const priceLevelParam = url.searchParams.get("priceLevel");

  const errors: { field: string; message: string }[] = [];
  let setting: "indoor" | "outdoor" | undefined;
  if (settingParam) {
    if (settingParam === "indoor" || settingParam === "outdoor") {
      setting = settingParam;
    } else {
      errors.push({ field: "setting", message: "Must be 'indoor' or 'outdoor'." });
    }
  }
  if (dateParam && !isRealDate(dateParam)) {
    errors.push({ field: "date", message: "Must be a real YYYY-MM-DD date." });
  }
  let weekday: DayKey | undefined;
  if (weekdayParam) {
    if ((WEEKDAYS as readonly string[]).includes(weekdayParam)) {
      weekday = weekdayParam as DayKey;
    } else {
      errors.push({ field: "weekday", message: "Must be sun..sat." });
    }
  }
  if (timeParam && parseTimeMinutes(timeParam) === null) {
    errors.push({ field: "time", message: "Must be HH:MM (24h)." });
  }
  let priceLevel: number | undefined;
  if (priceLevelParam) {
    const parsed = Number(priceLevelParam);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 4) {
      errors.push({ field: "priceLevel", message: "Must be an integer from 1 to 4." });
    } else {
      priceLevel = parsed;
    }
  }
  if (errors.length > 0) {
    return problem({
      slug: "invalid-request",
      title: "Invalid search query",
      status: 400,
      detail: "One or more search parameters are invalid.",
      instance: "/api/places",
      extensions: { errors },
    });
  }

  const dataset = getDefaultDataset();
  const results = searchPlaces(dataset, {
    q,
    type,
    district,
    setting,
    date: dateParam ?? undefined,
    weekday,
    time: timeParam ?? undefined,
    priceLevel,
    candidatesOnly: url.searchParams.get("candidatesOnly") === "true",
  });

  return Response.json({
    datasetVersion: dataset.version,
    total: results.length,
    places: results.map(toPlaceSummary),
    filters: getPlaceFilterOptions(dataset),
  });
}
