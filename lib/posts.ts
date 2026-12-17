import { randomBytes } from "node:crypto";
import { getAppState, saveAppState, type AppPost, type UserAccount } from "./app-store";
import { problem } from "./problem";

/**
 * Rule P3: Promotional posts NEVER reach the agent, regardless of approval status.
 * Any code path preparing context for the agent must exclude promotional posts via this guard.
 */
export function excludePromotionalPosts(posts: readonly AppPost[]): AppPost[] {
  return posts.filter((post) => post.kind !== "promotional");
}

/**
 * Public feed: moment posts and admin-approved promotional posts only.
 * Pending promotional posts are never returned publicly (Rule P3).
 */
export function listPublicPosts(): AppPost[] {
  const state = getAppState();
  return Object.values(state.posts)
    .filter((post) => post.status === "approved")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function handleCreatePost(request: Request, user: UserAccount): Promise<Response> {
  const instance = "/api/posts";
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const bodyObj = (parsed ?? {}) as Record<string, unknown>;
  const kind = bodyObj.kind === "promotional" ? "promotional" : "moment";
  const title = typeof bodyObj.title === "string" ? bodyObj.title.trim() : "";
  const body = typeof bodyObj.body === "string" ? bodyObj.body.trim() : "";
  const placeId =
    typeof bodyObj.placeId === "string" && bodyObj.placeId.trim().length > 0
      ? bodyObj.placeId.trim()
      : null;

  if (!title || !body) {
    return problem({
      slug: "invalid-request",
      title: "Invalid post",
      status: 400,
      detail: "Both title and body must be non-empty strings.",
      instance,
    });
  }

  if (kind === "promotional" && user.role !== "business") {
    return problem({
      slug: "business-account-required",
      title: "Business account required",
      status: 403,
      detail: "Only business accounts may submit promotional posts.",
      instance,
    });
  }

  const nowIso = new Date().toISOString();
  const post: AppPost = {
    id: `post-${randomBytes(4).toString("hex")}`,
    authorId: user.id,
    kind,
    placeId,
    title,
    body,
    // Rule P3: promotional posts always start pending until an admin approves them
    status: kind === "promotional" ? "pending" : "approved",
    createdAt: nowIso,
    approvedAt: kind === "moment" ? nowIso : null,
    approvedBy: null,
  };

  const state = getAppState();
  state.posts[post.id] = post;
  saveAppState();
  return Response.json({ post }, { status: 201 });
}

export function handleApprovePost(user: UserAccount, postId: string): Response {
  const instance = `/api/posts/${postId}/approve`;
  if (user.role !== "admin") {
    return problem({
      slug: "admin-required",
      title: "Admin privileges required",
      status: 403,
      detail: "Only an admin may approve promotional posts.",
      instance,
    });
  }

  const state = getAppState();
  const post = state.posts[postId];
  if (!post) {
    return problem({
      slug: "post-not-found",
      title: "Post not found",
      status: 404,
      detail: `No post ${postId} exists.`,
      instance,
    });
  }

  post.status = "approved";
  post.approvedAt = new Date().toISOString();
  post.approvedBy = user.id;
  saveAppState();
  return Response.json({ post }, { status: 200 });
}
