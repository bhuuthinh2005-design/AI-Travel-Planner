import { requireAuth } from "../../../lib/auth";
import { handleCreatePost, listPublicPosts } from "../../../lib/posts";

export async function GET(): Promise<Response> {
  return Response.json({ posts: listPublicPosts() }, { status: 200 });
}

export async function POST(request: Request): Promise<Response> {
  const auth = requireAuth(request, "/api/posts");
  if ("response" in auth) return auth.response;
  return handleCreatePost(request, auth.user);
}
