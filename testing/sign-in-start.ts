// "The sign-in button survives a deploy" as a unit-test check of a hub's own
// wiring (DESIGN-CONVENTIONS §4; ADOPTING.md "Making the sign-in button survive
// a deploy" has the test to copy).
//
// A button that is still a Server Action works in every test that loads the page
// and presses it in one build, and does nothing in a tab left open across a
// deploy. So this reads the hub's source for the button, and runs the hub's real
// route with its real Auth.js config, through the library itself, for where a
// press goes. No network: the identity provider's address list is answered here.
//
// The test hands it the library and the source files: this package depends on no
// sign-in library, and has no React and no node:* here. It does not look at
// proxy.ts (bypassOnSignOut).
import { CALLBACK_URL_FIELD, SIGN_IN_PATH, SIGN_IN_START_PATH } from "../session/policy";
import type { SourceFile } from "./scrollers.mjs";

type SignIn = (provider: string, options: { redirectTo?: string; redirect?: boolean }) => Promise<unknown>;

export type SignInStartWiring = {
  /** The hub's real `POST` from `app/auth/signin/start/route.ts`. */
  POST: (req: Request) => Response | Promise<Response>;
  /** The object the hub passes to `NextAuth(…)`, with its provider registered (set the provider's settings first). */
  config: object;
  /** `import * as library from "@auth/core"`: the library `next-auth` is built on. */
  library: { Auth: (req: Request, config: never) => Promise<unknown>; raw: symbol; skipCSRFCheck: symbol };
  /** Makes this the `signIn` the hub's route calls (the test's stand-in for next-auth's, which only runs inside Next.js). */
  setSignIn: (signIn: SignIn) => void;
  /** The hub's source: `collectSourceFiles(process.cwd(), ["app", "components", "lib"])` from `testing/scrollers`. */
  files: readonly SourceFile[];
  /** Where someone lands who asked for no page: what the hub passes to `signInStartRoute`. Default "/". */
  fallback?: string;
  /** Files that may hold a Server Action the scan reports, each with the reason. An entry with no reason, or no longer needed, is reported. */
  allow?: Record<string, string>;
};

const HUB = "https://hub.example";
const ASKED = "/asked-for?tab=1";

/** What is wrong with the wiring, in words; empty when the button works across a deploy. */
export async function signInStartIssues({ POST, config, library, setSignIn, files, fallback = "/", allow = {} }: SignInStartWiring): Promise<string[]> {
  const issues = sourceIssues(files, allow);
  const { basePath = "/api/auth", secret = "for-this-test-only", ...rest } = config as { basePath?: string; secret?: unknown };
  let started = 0;
  let cookies: { name: string; value: string }[] = [];
  // What next-auth's signIn does (next-auth/lib/actions.js), without Next.js around it.
  setSignIn(async (provider, options) => {
    started++;
    const answer = (await library.Auth(
      new Request(`${HUB}${basePath}/signin/${provider}`, { method: "POST", body: new URLSearchParams({ callbackUrl: options.redirectTo ?? "/" }) }),
      { ...rest, basePath, secret, trustHost: true, raw: library.raw, skipCSRFCheck: library.skipCSRFCheck, logger: { error() {}, warn() {}, debug() {} } } as never,
    )) as Response | { redirect?: string; cookies?: { name: string; value: string }[] };
    // A start that failed comes back as a Response, to a page of the library's own or to nowhere.
    const failed = answer instanceof Response;
    cookies = failed ? [] : (answer.cookies ?? []);
    const location = (failed ? answer.headers.get("location") : answer.redirect) ?? `${HUB}${basePath}/signin/${provider}?`;
    if (options.redirect !== false) throw Object.assign(new Error("NEXT_REDIRECT"), { digest: `NEXT_REDIRECT;push;${location};307;` });
    return location;
  });

  const press = async (callbackUrl: string, headers: Record<string, string>) => {
    started = 0;
    cookies = [];
    try {
      const res = await POST(new Request(HUB + SIGN_IN_START_PATH, { method: "POST", headers: { host: "hub.example", ...headers }, body: new URLSearchParams({ [CALLBACK_URL_FIELD]: callbackUrl }) }));
      return { status: res.status, location: res.headers.get("location") ?? "" };
    } catch (error) {
      return { status: 0, location: `an error (${error instanceof Error ? error.message : String(error)})` };
    }
  };
  const says = (got: { status: number; location: string }) => `it answered ${got.status || "with"} ${got.location || "and no address"}`;
  const comesBackTo = () => cookies.filter((c) => c.name.endsWith("callback-url")).map((c) => c.value).join(", ");

  const realFetch = globalThis.fetch;
  const realError = console.error;
  globalThis.fetch = addressList;
  try {
    const own = { "sec-fetch-site": "same-origin", origin: HUB };
    const got = await press(ASKED, own);
    if (!started) return [...issues, `A press never reached the hub's signIn (${says(got)}): build the route with signInStartRoute, and check setSignIn is what the route calls.`];
    if (got.status !== 303) issues.push(`A press must be answered 303, or the browser posts the form on; ${says(got)}.`);
    if (!goesToProvider(got.location)) issues.push(`A press does not lead to the identity provider; ${says(got)}. Check the provider id and that the config has it.`);
    else if (comesBackTo() !== HUB + ASKED) issues.push(`After signing in the person would land on "${comesBackTo()}", not the page asked for ("${HUB + ASKED}").`);

    await press("https://elsewhere.example/x", own);
    if (cookies.length && comesBackTo() !== HUB + fallback) issues.push(`Asked to come back to another site, the person would land on "${comesBackTo()}", not on "${HUB + fallback}".`);

    const quiet = await press(ASKED, { origin: HUB });
    if (!started) issues.push(`A press from the hub's own page in a browser that sends no Sec-Fetch-Site is refused; ${says(quiet)}.`);

    for (const [what, headers] of [
      ["Sec-Fetch-Site", { "sec-fetch-site": "cross-site", origin: "https://elsewhere.example" }],
      ["Origin alone", { origin: "https://elsewhere.example" }],
    ] as const) {
      const foreign = await press(ASKED, headers);
      if (started) issues.push(`A press from another site (by ${what}) starts a sign-in: build the route with signInStartRoute.`);
      else if (foreign.location.split("?")[0] !== SIGN_IN_PATH) issues.push(`A refused press must show the sign-in page; ${says(foreign)}.`);
    }

    // The identity provider can't be reached: the library answers with an error page of its own.
    globalThis.fetch = async () => { throw new Error("signInStartIssues: the identity provider is down"); };
    console.error = () => {}; // the hub's onError reports this one, as it should
    const down = await press(ASKED, own);
    const shown = new URL(down.location || "/", HUB);
    if (shown.origin !== HUB || shown.pathname !== SIGN_IN_PATH || !shown.searchParams.has("error") || shown.searchParams.get(CALLBACK_URL_FIELD) !== ASKED) {
      issues.push(`When the identity provider can't be reached the person must be back on the sign-in page, with an error and the page asked for; ${says(down)}.`);
    }
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
  }
  return issues;
}

/** The provider's published address list, for any issuer; nothing else may be asked. */
const addressList = async (input: Request | URL | string): Promise<Response> => {
  const url = String(input instanceof Request ? input.url : input);
  const [issuer, list] = url.split("/.well-known/");
  if (!list) throw new Error(`signInStartIssues: unexpected request to ${url}`);
  return Response.json({ issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token` });
};

function goesToProvider(location: string): boolean {
  if (!URL.canParse(location)) return false;
  const url = new URL(location);
  return url.origin !== HUB && (url.searchParams.get("redirect_uri") ?? "").startsWith(`${HUB}/`);
}

/** Comments out, code and strings kept. */
const withoutComments = (source: string) =>
  source.replace(/"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (found) => (found[0] === "/" ? " " : found));

function sourceIssues(files: readonly SourceFile[], allow: Record<string, string>): string[] {
  const issues: string[] = [];
  const code = files.map(({ path, source }) => ({ path: path.replaceAll("\\", "/"), source: withoutComments(source) }));
  // Under app/auth any Server Action counts, whatever its helper is called; elsewhere one that signs in.
  const actions = code.filter(({ path, source }) => /["']use server["']/.test(source) && (/(^|\/)app\/auth\//.test(path) || /\bsignIn\b/.test(source))).map((f) => f.path);
  for (const path of actions) {
    if (!allow[path]) issues.push(`${path} holds a Server Action for sign-in: its id changes with every build, so the button does nothing in a tab left open across a deploy. Post a plain form to SIGN_IN_START_PATH.`);
  }
  for (const [path, reason] of Object.entries(allow)) {
    if (!reason.trim()) issues.push(`allow["${path}"] gives no reason.`);
    else if (!actions.includes(path)) issues.push(`allow["${path}"] is no longer needed: remove it.`);
  }
  const forms = code.flatMap(({ source }) => source.match(/<form\b[\s\S]*?<\/form>/g) ?? []);
  const start = forms.filter((form) => /\baction=\{?\s*(?:SIGN_IN_START_PATH\b|["']\/auth\/signin\/start["'])/.test(form));
  if (!start.length) issues.push("No form posts to SIGN_IN_START_PATH: the sign-in page's button does not use the route.");
  for (const form of start) {
    if (!/\bmethod=\{?\s*["']post["']/i.test(form)) issues.push('The sign-in form has no method="post": a press would only show the sign-in page again.');
    const field = (form.match(/<input\b[^<]*/g) ?? []).find((input) => /\bname=\{?\s*(?:CALLBACK_URL_FIELD\b|["']callbackUrl["'])/.test(input));
    if (!field) issues.push("The sign-in form does not carry the page to come back to: add the hidden CALLBACK_URL_FIELD input.");
    else if (!/\b(?:value|defaultValue)=(?!\{?\s*(?:""|''))/.test(field)) issues.push("The sign-in form's CALLBACK_URL_FIELD input has no value: everyone would land on the front door. Give it the page's checked address.");
  }
  return issues;
}
