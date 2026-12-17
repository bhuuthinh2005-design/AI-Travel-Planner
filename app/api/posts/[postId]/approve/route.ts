import { requireAuth } from "../../../../../lib/auth";
import { handleApprovePost } from "../../../../../lib/posts";

export async function POST(
  request: Request,
  context: { params: Promise<{ postId: string }> },
): Promise<Response> {
  const { postId } = await context.params;
  const auth = requireAuth(request, `/api/posts/${postId}/approve`);
  if ("response" in auth) return auth.response;
  return handleApprovePost(auth.user, postId);
}
