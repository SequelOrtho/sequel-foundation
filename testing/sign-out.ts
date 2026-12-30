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
//
// With `refused` (v0.58.0) it also checks what a person is told. A session this
// browser signed out of must land on the plain sign-in page, and a session the
// hub refused for another reason on its "Your session has ended" state: the
// proxy asks `signedOutHere` (session/policy) before it passes `sayEnded`.
//
// Since v0.62.1 it says so when the route was not given `leftover`, with or
// without `refused`; with it, it also sends the route the leftover of a held
// Sign Out (session/leftover-sign-out) and reads which cookies the answer changes.
import { SESSION_ENDED_PARAM, SIGN_OUT_ALREADY_POSTED, SIGN_OUT_AS_PAGE_WENT_PARAM, TAKES_LEFTOVER } from "../session/policy";
import { SIGNED_IN_AT_CLAIM, SIGNED_OUT_AT_COOKIE, SIGNED_OUT_SEEN_CLAIM } from "../session/signed-out-marker";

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
  /**
   * For a hub whose proxy passes `sayEnded` to `signedOutResponse`. Left out,
   * what a refused person is told is not checked.
   */
  refused?: {
    /**
     * Where the hub's real proxy sends a page request that has no session and
     * carries exactly this Cookie header: the answer's `location`, or null.
     */
    signInAddress: (cookieHeader: string) => string | null | undefined | Promise<string | null | undefined>;
    /**
     * A session cookie holding these claims, sealed as the hub's sign-in library
     * seals its own, as it stands in a Cookie header: `name=value`. On Auth.js:
     * `authjs.session-token=${await encode({ token: claims, salt: "authjs.session-token", secret })}`.
     */
    sessionCookie: (claims: Record<string, unknown>) => string | Promise<string>;
  };
};

/** What is wrong with the wiring, in words; empty when Sign Out holds. */
export async function signOutHoldsIssues({ config, POST, setCookies, signIn, refused }: SignOutWiring): Promise<string[]> {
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
  const words = refused ? await refusedWordsIssues(refused) : [];
  issues.push(...words);
  if (!(TAKES_LEFTOVER in POST)) issues.push(`The sign-out route was not given \`leftover\`, so the second post of a held Sign Out can sign out somebody who has signed in since: ${PASS_LEFTOVER}.`);
  // Only with a session cookie known to be taken for one: the words above have just shown it.
  else if (refused && words.length === 0) issues.push(...(await leftoverIssues(POST, refused.sessionCookie)));
  return issues;
}

const PASS_LEFTOVER =
  "pass signOutRoute `leftover: { getToken, secret, recordEnded }` (ADOPTING.md \"At the v0.62.1 pin\"), and export its POST as it is";

/** The leftover of a held Sign Out, sent to the hub's route: it changes no cookie for an ended session, and acts for a live one. */
async function leftoverIssues(POST: SignOutWiring["POST"], sessionCookie: NonNullable<SignOutWiring["refused"]>["sessionCookie"]): Promise<string[]> {
  const now = Date.now();
  const time = now - 1_000;
  const changes = async (claims: Record<string, unknown>) => {
    const cookie = `${await sessionCookie({ email: "person@example.test", sub: "foundation-check", ...claims })}; ${SIGNED_OUT_AT_COOKIE}=${time}`;
    const address = `https://hub.example/auth/sign-out?${SIGN_OUT_AS_PAGE_WENT_PARAM}=${SIGN_OUT_ALREADY_POSTED}`;
    return (await POST(new Request(address, { method: "POST", headers: { cookie } }))).headers.getSetCookie().length > 0;
  };
  const issues: string[] = [];
  if (await changes({ [SIGNED_IN_AT_CLAIM]: now - 60_000 })) {
    issues.push(`The leftover of a Sign Out that carries the ended session still changes this browser's cookies: the \`secret\` or \`getToken\` in \`leftover\` does not open the hub's own session cookie, or that cookie has a name the library's reader does not open (it opens authjs.session-token, with or without __Secure-). ${PASS_LEFTOVER}, and keep the library's own cookie name.`);
  }
  if (!(await changes({ [SIGNED_IN_AT_CLAIM]: now - 500, [SIGNED_OUT_SEEN_CLAIM]: time }))) {
    issues.push("A sign-out sent as the page went leaves a session that is still live signed in: build the route with signOutRoute and change nothing in it.");
  }
  return issues;
}

const USE_SIGNED_OUT_HERE =
  "pass `sayEnded: !(await signedOutHere(req, { getToken, secret }))` to signedOutResponse (session/policy), and delete a file of the hub's own that did this; where that is done, the session cookie may have a name the library's reader does not open (it opens authjs.session-token, with or without __Secure-): keep the library's own";

/** What a refused person is told: four requests through the hub's proxy, each with no session. */
async function refusedWordsIssues({ signInAddress, sessionCookie }: NonNullable<SignOutWiring["refused"]>): Promise<string[]> {
  const now = Date.now();
  const saysEnded = async (cookieHeader: string): Promise<boolean | null> => {
    const location = await signInAddress(cookieHeader);
    if (typeof location !== "string" || !location) return null;
    return new URL(location, "https://hub.example").searchParams.has(SESSION_ENDED_PARAM);
  };
  const person = { email: "person@example.test" };
  const before = await sessionCookie({ ...person, [SIGNED_IN_AT_CLAIM]: now - 60_000 });
  const marker = `${SIGNED_OUT_AT_COOKIE}=${now - 1_000}`;

  const ended = await saysEnded(before);
  if (ended === null) return ["The proxy gave no sign-in address for a page request with no session, so what a refused person is told was not checked."];
  if (!ended) {
    return [
      `A refused session is not told it has ended, so what a person who signed out is told was not checked: the proxy passes no \`sayEnded\`, or \`sessionCookie\` gave a cookie it does not take for a session. One such is a cookie with a name the library's reader does not open (it opens authjs.session-token, with or without __Secure-): keep the library's own cookie name.`,
    ];
  }
  const issues: string[] = [];
  if (await saysEnded(`${before}; ${marker}`)) {
    issues.push(`A person who has just signed out is told "Your session has ended" when a late answer puts the old cookie back: ${USE_SIGNED_OUT_HERE}.`);
  }
  const old = `${SIGNED_OUT_AT_COOKIE}=${now - 60_000}`;
  const since = await sessionCookie({ ...person, [SIGNED_IN_AT_CLAIM]: now - 50_000, [SIGNED_OUT_SEEN_CLAIM]: now - 60_000 });
  if (!(await saysEnded(`${since}; ${old}`))) {
    issues.push(`A session that signed in after this browser's last Sign Out, and was refused, is not told it has ended: ${USE_SIGNED_OUT_HERE}.`);
  }
  const unreadable = `${before.slice(0, before.indexOf("=") + 1)}not-a-session`;
  if (!(await saysEnded(`${unreadable}; ${marker}`))) {
    issues.push(`A session cookie that can't be opened is taken for one this browser signed out of: ${USE_SIGNED_OUT_HERE}.`);
  }
  return issues;
}

// "Sign Out waits for a save" (v0.58.3), as far as a hub's source can say it.
// The wait is the browser's: `SignOutForm` holds the press while a save the
// page has under way is answered, and `SessionWatch` is what counts the saves.
// A hub whose Sign Out is a form of its own, or that turned the counting off
// and wraps nothing itself, builds and passes its tests, and loses the edit.
// This reads the source and reports only what is certain; ADOPTING.md has the
// one browser test that shows the wait itself.

/** A file as `collectSourceFiles` from `testing/scrollers` gives it. */
export type SignOutSourceFile = { path: string; source: string };

// Comments say what the code used to do; they are not the code. A comment
// mark inside a string ("/api/*", "https://…") is not a comment: one that
// follows an odd number of quote marks on its line is left alone.
function withoutComments(source: string): string {
  const inString = (before: string) => ['"', "'", "`"].some((quote) => before.split(quote).length % 2 === 0);
  let out = "";
  let block = false;
  for (const line of source.split("\n")) {
    let rest = line;
    let kept = "";
    for (;;) {
      if (block) {
        const end = rest.indexOf("*/");
        if (end < 0) break;
        block = false;
        rest = rest.slice(end + 2);
        continue;
      }
      const at = rest.search(/\/\/|\/\*/);
      if (at < 0) {
        kept += rest;
        break;
      }
      if (inString(kept + rest.slice(0, at))) {
        // A mark inside a string is kept, and the search goes on after it.
        kept += rest.slice(0, at + 2);
        rest = rest.slice(at + 2);
        continue;
      }
      kept += rest.slice(0, at);
      if (rest.startsWith("//", at)) break;
      block = true;
      rest = rest.slice(at + 2);
    }
    out += `${kept}\n`;
  }
  return out;
}

/**
 * What in the hub's source keeps Sign Out from waiting for a save; empty when
 * nothing does. It reports three things and no others: no `SignOutForm`
 * anywhere; a `<form>` of the hub's own whose `action` is the sign-out
 * address; `trackSaves={false}` on `SessionWatch` with no call of `trackSave`
 * in any file. It does not find a single save that skips the wait.
 *
 * Not read, and so never reported: a `trackSaves` that is not written as
 * `{false}`, or that follows a prop with a `>` in it (an arrow function); a
 * `<form>` whose `action` follows such a prop, or is a name other than
 * `SIGN_OUT_PATH`; a sign-out sent by script; whether a save that does not
 * use fetch is wrapped in `trackSave`; and a comment on a line where an
 * apostrophe in the page's words comes before it (it is read as code).
 */
export function signOutWaitIssues(files: readonly SignOutSourceFile[]): string[] {
  const read = files.map(({ path, source }) => ({ path: path.replaceAll("\\", "/"), code: withoutComments(source) }));
  const any = (pattern: RegExp) => read.some(({ code }) => pattern.test(code));
  const issues: string[] = [];
  if (!any(/<SignOutForm\b/)) {
    issues.push("No file renders SignOutForm: a Sign Out button of the hub's own posts at once, and a save still on its way can be refused.");
  }
  for (const { path, code } of read) {
    // Inside a <form> tag only: `action` is also a prop of SignOutForm itself.
    if (/<form\b[^>]*\baction=\{?\s*(?:["'`]\/auth\/sign-out\/?["'`]|SIGN_OUT_PATH)\s*\}?/.test(code)) {
      issues.push(`${path}: a form of the hub's own posts the sign-out. It does not wait for a save; use SignOutForm.`);
    }
  }
  const wraps = any(/\btrackSave\s*\(/);
  if (!any(/<SessionWatch\b/)) {
    if (!wraps) issues.push("No file renders SessionWatch and none calls trackSave: nothing counts the page's saves, so Sign Out has nothing to wait for.");
  } else if (!wraps) {
    for (const { path, code } of read) {
      if (/<SessionWatch\b[^>]*\btrackSaves=\{\s*false\s*\}/.test(code)) {
        issues.push(`${path}: SessionWatch has trackSaves={false} and no file calls trackSave: nothing counts the page's saves, so Sign Out has nothing to wait for.`);
      }
    }
  }
  return issues;
}
