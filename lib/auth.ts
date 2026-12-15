import { getAppState, type UserAccount } from "./app-store";
import { problem } from "./problem";

export const SESSION_COOKIE = "atp_session";

function parseCookieHeader(header: string | null): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(val);
  }
  return out;
}

export function extractSessionToken(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  if (auth.startsWith("Bearer ")) {
    const token = auth.slice(7).trim();
    if (token) return token;
  }
  const cookies = parseCookieHeader(request.headers.get("cookie"));
  if (cookies[SESSION_COOKIE]) {
    return cookies[SESSION_COOKIE];
  }
  return null;
}

export function getAuthenticatedUser(request: Request): UserAccount | null {
  const token = extractSessionToken(request);
  if (!token) return null;
  const state = getAppState();
  const userId = state.tokens[token];
  if (!userId) return null;
  return state.users[userId] ?? null;
}

export function requireAuth(
  request: Request,
  instance: string,
): { user: UserAccount } | { response: Response } {
  const user = getAuthenticatedUser(request);
  if (!user) {
    return {
      response: problem({
        slug: "unauthenticated",
        title: "Authentication required",
        status: 401,
        detail: "Sign in or send a valid Authorization: Bearer <token> header.",
        instance,
        headers: { "WWW-Authenticate": "Bearer" },
      }),
    };
  }
  return { user };
}

export function toPublicUser(u: UserAccount) {
  return {
    id: u.id,
    email: u.email,
    displayName: u.displayName,
    interests: u.interests,
    visitedPlaceIds: u.visitedPlaceIds,
  };
}
