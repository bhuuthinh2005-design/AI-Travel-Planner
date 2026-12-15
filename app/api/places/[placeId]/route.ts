import { getDefaultDataset, isCandidatePlace } from "../../../../lib/dataset";
import { problem } from "../../../../lib/problem";

export async function GET(
  _request: Request,
  context: { params: Promise<{ placeId: string }> },
): Promise<Response> {
  const { placeId } = await context.params;
  const dataset = getDefaultDataset();
  const place = dataset.places.get(placeId);
  if (!place) {
    return problem({
      slug: "place-not-found",
      title: "Place not found",
      status: 404,
      detail: `No place ${placeId} exists in the shared dataset.`,
      instance: `/api/places/${placeId}`,
    });
  }
  return Response.json({
    ...place,
    isCandidate: isCandidatePlace(place),
  });
}
