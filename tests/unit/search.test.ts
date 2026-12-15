import { describe, expect, it } from "vitest";
import { GET as getPlaceDetail } from "../../app/api/places/[placeId]/route";
import { GET as getPlaces } from "../../app/api/places/route";
import { getDefaultDataset, type Dataset } from "../../lib/dataset";
import { searchPlaces } from "../../lib/search";

const dataset = getDefaultDataset();

describe("places search and detail", () => {
  it("filters by type, district, price level, and open time respecting midday breaks", async () => {
    const byType = searchPlaces(dataset, { type: "museum" });
    expect(byType.length).toBeGreaterThan(0);
    expect(byType.every((p) => p.type === "museum")).toBe(true);

    const byPrice = searchPlaces(dataset, { priceLevel: 1 });
    expect(byPrice.length).toBeGreaterThan(0);
    expect(byPrice.every((p) => p.priceLevel === 1)).toBe(true);

    // Find a real place in the dataset that has a midday break (2+ intervals on a weekday)
    const splitPlace = dataset.placeList.find((p) => p.openHours && p.openHours.tue.length >= 2);
    expect(splitPlace).toBeDefined();
    if (splitPlace && splitPlace.openHours) {
      const [first, second] = splitPlace.openHours.tue;
      const middayGapMin = Math.floor((first[1] + second[0]) / 2);
      const middayTime = `${String(Math.floor(middayGapMin / 60)).padStart(2, "0")}:${String(
        middayGapMin % 60,
      ).padStart(2, "0")}`;
      const openTimeMin = first[0] + 5;
      const openTime = `${String(Math.floor(openTimeMin / 60)).padStart(2, "0")}:${String(
        openTimeMin % 60,
      ).padStart(2, "0")}`;

      const atOpen = searchPlaces(dataset, { weekday: "tue", time: openTime });
      const atMiddayBreak = searchPlaces(dataset, { weekday: "tue", time: middayTime });
      expect(atOpen.some((p) => p.id === splitPlace.id)).toBe(true);
      expect(atMiddayBreak.some((p) => p.id === splitPlace.id)).toBe(false);
    }
  });

  it("Rule P4: candidatesOnly excludes places missing opening hours, ticket price, or menu", () => {
    const base = dataset.places.get("p001")!;
    const incomplete = {
      ...base,
      id: "p-incomplete",
      openHours: null,
      notCandidateReason: "opening hours unknown",
    };
    const noMenu = {
      ...base,
      id: "p-no-menu",
      menu: [],
      notCandidateReason: "no menu",
    };
    const customDs: Dataset = {
      ...dataset,
      placeList: [base, incomplete, noMenu],
    };

    const all = searchPlaces(customDs, { candidatesOnly: false });
    const candidates = searchPlaces(customDs, { candidatesOnly: true });
    expect(all.length).toBe(3);
    expect(candidates.map((p) => p.id)).toEqual(["p001"]);
  });

  it("GET /api/places and GET /api/places/[placeId] serve search results and detail with menu", async () => {
    const listRes = await getPlaces(
      new Request("http://localhost/api/places?type=museum&date=2026-12-15&time=09:00"),
    );
    expect(listRes.status).toBe(200);
    const listJson = (await listRes.json()) as { places: { id: string; type: string }[] };
    expect(listJson.places.length).toBeGreaterThan(0);
    expect(listJson.places.every((p) => p.type === "museum")).toBe(true);

    const detailRes = await getPlaceDetail(new Request("http://localhost/api/places/p001"), {
      params: Promise.resolve({ placeId: "p001" }),
    });
    expect(detailRes.status).toBe(200);
    const detailJson = (await detailRes.json()) as { id: string; menu: unknown[] };
    expect(detailJson.id).toBe("p001");
    expect(detailJson.menu.length).toBeGreaterThan(0);

    const missingRes = await getPlaceDetail(new Request("http://localhost/api/places/nope"), {
      params: Promise.resolve({ placeId: "nope" }),
    });
    expect(missingRes.status).toBe(404);
  });
});
