import { getAppState } from "../../../../lib/app-store";
import { SESSION_COOKIE, toPublicUser } from "../../../../lib/auth";
import { problem } from "../../../../lib/problem";

export async function POST(request: Request): Promise<Response> {
  const instance = "/api/auth/login";
  let parsed: unknown;
  try {
    parsed = await request.json();
  } catch {
    parsed = undefined;
  }
  const email = (parsed as { email?: unknown } | undefined)?.email;
  const password = (parsed as { password?: unknown } | undefined)?.password;
  if (typeof email !== "string" || typeof password !== "string") {
    return problem({
      slug: "invalid-request",
      title: "Invalid credentials payload",
      status: 400,
      detail: "Provide email and password strings.",
      instance,
    });
  }

  const state = getAppState();
  const user = Object.values(state.users).find(
    (u) => u.email.toLowerCase() === email.trim().toLowerCase() && u.password === password,
  );
  if (!user) {
    return problem({
      slug: "invalid-credentials",
      title: "Invalid email or password",
      status: 401,
      detail: "Check the demo account credentials in PA3.md.",
      instance,
    });
  }

  return Response.json(
    { user: toPublicUser(user), token: user.token },
    {
      status: 200,
      headers: {
        "Set-Cookie": `${SESSION_COOKIE}=${encodeURIComponent(user.token)}; HttpOnly; SameSite=Lax; Path=/`,
      },
    },
  );
}
