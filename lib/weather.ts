import type { Dataset, WeatherDay } from "./dataset";

const HCMC_LAT = 10.7769;
const HCMC_LON = 106.7009;

let liveCache: { fetchedAt: number; days: Map<string, WeatherDay> } | null = null;
const LIVE_CACHE_TTL_MS = 30 * 60 * 1000;

/**
 * Fetches live 7-day hourly rain forecast from Open-Meteo (CC BY 4.0) for Ho Chi Minh City.
 * Only used on live deployment requests; CLI/eval runs always read from data/weather.json.
 */
export async function fetchLiveOpenMeteoWeather(): Promise<Map<string, WeatherDay>> {
  if (liveCache && Date.now() - liveCache.fetchedAt < LIVE_CACHE_TTL_MS) {
    return liveCache.days;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const url =
      `https://api.open-meteo.com/v1/forecast?latitude=${HCMC_LAT}&longitude=${HCMC_LON}` +
      `&hourly=precipitation_probability&timezone=Asia%2FHo_Chi_Minh&forecast_days=7`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return new Map();
    const data = (await res.json()) as {
      hourly?: { time?: string[]; precipitation_probability?: (number | null)[] };
    };
    const times = data.hourly?.time ?? [];
    const probs = data.hourly?.precipitation_probability ?? [];
    const days = new Map<string, WeatherDay>();
    for (let i = 0; i < times.length; i++) {
      const ts = times[i];
      const [date, hhmm] = ts.split("T");
      const hour = Number((hhmm ?? "00").slice(0, 2));
      if (!date || !Number.isInteger(hour) || hour < 0 || hour > 23) continue;
      let entry = days.get(date);
      if (!entry) {
        entry = { holiday: null, rain: Array.from({ length: 24 }, () => null) };
        days.set(date, entry);
      }
      entry.rain[hour] = typeof probs[i] === "number" ? probs[i] : null;
    }
    liveCache = { fetchedAt: Date.now(), days };
    return days;
  } catch {
    return new Map();
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveWeatherDay(
  date: string,
  dataset: Dataset,
  useLiveWeather: boolean,
  weatherOverride?: Map<string, WeatherDay>,
): Promise<WeatherDay | null> {
  if (weatherOverride?.has(date)) {
    return weatherOverride.get(date) ?? null;
  }
  if (useLiveWeather) {
    const live = await fetchLiveOpenMeteoWeather();
    if (live.has(date)) return live.get(date) ?? null;
  }
  return dataset.weather.get(date) ?? null;
}
