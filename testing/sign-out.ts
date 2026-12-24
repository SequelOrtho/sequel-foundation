// "Sign Out holds" as a unit-test check of a hub's own wiring (DESIGN-CONVENTIONS
// §4; ADOPTING.md "Making Sign Out hold" has the test to copy).
//
// The check in `holdSignOut` can be off without a word: the pin moved and the
// jwt callback was never wrapped, the cookie reader gives nothing back, or a hub
// shown inside a frame left the marker SameSite=Lax. In each the hub builds, its
// tests pass and the marker is there to see on the sign-out answer. This runs the
// hub's real callback, real reader and real route through one sign-out and says
// what is wrong. It sees the config as the test loaded it: a hub that turns its
// frame mode on from a setting runs it with the setting off and on. No React, no next/*, no database: the test hands it the pieces.
import { SIGNED_IN_AT_CLAIM, SIGNED_OUT_AT_COOKIE } from "../session/signed-out-marker";

export type SignOutWiring = {
  /** The object the hub passes to `NextAuth(…)`: its real `jwt` callback and cookie settings. */
  config: {
    callbacks?: { jwt?: (args: never) => unknown };
    cookies?: { sessionToken?: { options?: { sameSite?: unknown } } };
  };
  /** The hub's real `POST` from `app/auth/sign-out/route.ts`. */
  POST: (req: Request) => Response | Promise<Response>;
  /** Makes the hub's cookie reader see exactly these cookies from now on (the test's stand-in for `cookies()`). */
  setCookies: (cookies: Record<string, string>) => void;
  /** Extra arguments for the sign-in call, for a hub whose callback needs more than a user and a profile with an email. */
  signIn?: Record<string, unknown>;
};

/** What is wrong with the wiring, in words; empty when Sign Out holds. */
export async function signOutHoldsIssues({ config, POST, setCookies, signIn }: SignOutWiring): Promise<string[]> {
  const jwt = config.callbacks?.jwt as ((args: Record<string, unknown>) => unknown) | undefined;
  if (!jwt) return ["The config has no jwt callback: wrap one in holdSignOut, even one that only returns the token."];
  const call = async (args: Record<string, unknown>) => (await jwt(args)) as Record<string, unknown> | null;
  const signInArgs = () => ({
    token: {},
    user: { email: "person@example.test" },
    account: { provider: "test" },
    profile: { email: "person@example.test" },
    trigger: "signIn",
    ...structuredClone(signIn ?? {}),
  });

  setCookies({});
  const token = await call(signInArgs());
  if (!token) return ["The jwt callback refused the test's sign-in, so nothing was checked: pass what it needs in `signIn`."];
  if (!(SIGNED_IN_AT_CLAIM in token)) return ["The jwt callback is not wrapped in holdSignOut: a sign-in records no time, so Sign Out is not checked."];
  if (!(await call({ token: { ...token } }))) return ["The jwt callback refused a signed-in session before any Sign Out."];

  const answer = await POST(new Request("https://hub.example/auth/sign-out", { method: "POST" }));
  const marker = answer.headers.getSetCookie().find((c) => c.startsWith(`${SIGNED_OUT_AT_COOKIE}=`));
  if (!marker) return [`The sign-out answer does not set ${SIGNED_OUT_AT_COOKIE}: build the route with signOutRoute.`];

  const issues: string[] = [];
  const framed = String(config.cookies?.sessionToken?.options?.sameSite).toLowerCase() === "none";
  if (framed && !/;\s*SameSite=None/i.test(marker)) {
    issues.push('The session cookie is SameSite=None and the marker is not, so it is never sent inside a frame: pass cookieSameSite: "none" to signOutRoute.');
  }

  setCookies({ [SIGNED_OUT_AT_COOKIE]: marker.slice(marker.indexOf("=") + 1).split(";")[0] });
  if (await call({ token: { ...token } })) {
    issues.push(`A session from before Sign Out is still accepted: readCookie did not give back ${SIGNED_OUT_AT_COOKIE}.`);
  }
  const next = await call(signInArgs());
  if (!next || !(await call({ token: { ...next } }))) issues.push("A sign-in after Sign Out is refused.");
  setCookies({});
  return issues;
}
