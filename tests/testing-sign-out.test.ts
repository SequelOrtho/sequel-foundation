import { describe, expect, it } from "vitest";
import { TAKES_LEFTOVER, holdSignOut, signOutRoute, signedOutHere, signedOutResponse, type HoldSignOutOptions, type LeftoverSignOutOptions } from "../session/policy";
import { signOutHoldsIssues, type SignOutWiring } from "../testing/sign-out";

type Args = { token: Record<string, unknown>; account?: object | null; profile?: { email?: string; oid?: string } };

// A stand-in for the library's seal and its reader.
const sealed = (claims: Record<string, unknown>) => `authjs.session-token=${Buffer.from(JSON.stringify(claims)).toString("base64url")}`;
const reader = async ({ req }: { req: { headers: Headers } }) => {
  const value = /authjs\.session-token=([^;]+)/.exec(req.headers.get("cookie") ?? "")?.[1];
  return value ? (JSON.parse(Buffer.from(value, "base64url").toString()) as object) : null;
};
const LEFTOVER: LeftoverSignOutOptions = { getToken: reader as never, secret: "s", recordEnded: null };

// A hub in miniature: a cookie store in place of next/headers, and the three wirings.
function hub({ readCookie, wrapped = true, session = "lax", marker = "lax", own = ({ token }: Args) => token as Args["token"] | null, leftover = LEFTOVER }: {
  readCookie?: HoldSignOutOptions["readCookie"]; wrapped?: boolean; session?: string; marker?: "lax" | "none"; own?: (a: Args) => Args["token"] | null; leftover?: LeftoverSignOutOptions | null;
} = {}): SignOutWiring {
  let store: Record<string, string> = {};
  return {
    config: {
      callbacks: { jwt: wrapped ? holdSignOut({ readCookie: readCookie ?? (async (n) => store[n]), onError: () => {} }, own) : own },
      cookies: { sessionToken: { options: { sameSite: session } } },
    },
    POST: signOutRoute({ endSession: async () => undefined, cookieSameSite: marker, ...(leftover && { leftover }) }).POST,
    setCookies: (c) => void (store = c),
  };
}
const only = async (w: SignOutWiring, words: RegExp) => {
  const issues = await signOutHoldsIssues(w);
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatch(words);
};

describe("signOutHoldsIssues", () => {
  it("finds nothing in a hub that is wired, framed or not", async () => {
    expect(await signOutHoldsIssues(hub())).toEqual([]);
    expect(await signOutHoldsIssues(hub({ session: "none", marker: "none" }))).toEqual([]);
    const { config, ...rest } = hub();
    expect(await signOutHoldsIssues({ ...rest, config: { callbacks: config.callbacks } })).toEqual([]);
  });
  it("silent-off 1: the callback is not wrapped, or there is none", async () => {
    await only(hub({ wrapped: false }), /not wrapped in holdSignOut/);
    await only({ ...hub(), config: {} }, /no jwt callback/);
  });
  it("silent-off 2: the reader never gives the marker back", async () => {
    await only(hub({ readCookie: () => undefined }), /still accepted: readCookie/);
    await only(hub({ readCookie: () => "[object Object]" }), /still accepted: readCookie/);
    await only(hub({ readCookie: () => { throw new Error("x"); } }), /still accepted: readCookie/);
  });
  it("silent-off 3: a framed hub left the marker Lax", async () => {
    await only(hub({ session: "none" }), /cookieSameSite: "none"/);
    await only(hub({ session: "None" }), /cookieSameSite: "none"/);
  });
  it("a sign-out route of the hub's own that sets no marker", async () => {
    await only({ ...hub(), POST: () => new Response(null, { status: 303 }) }, /does not set sequel\.signed-out-at/);
  });
  it("a hub that signs people straight out after a sign-in that follows a Sign Out", async () => {
    await only(hub({ own: ({ token }) => (token.signedOutSeen ? null : token) }), /^A sign-in after Sign Out is refused\.$/);
    let signIns = 0;
    await only(hub({ own: ({ token, account }) => (account && ++signIns > 1 ? null : token) }), /^A sign-in after Sign Out is refused\.$/);
  });
  it("never passes without checking: a refused test sign-in is an issue, and `signIn` supplies what the hub needs", async () => {
    const picky = hub({ own: ({ token, account, profile }) => (account && !profile?.oid ? null : token) });
    await only(picky, /nothing was checked/);
    expect(await signOutHoldsIssues({ ...picky, signIn: { profile: { oid: "1" } } })).toEqual([]);
    await only(hub({ own: ({ token, account }) => (account ? token : null) }), /before any Sign Out/);
  });
});

// v0.58.0: what a refused person is told. A proxy in miniature, and a stand-in for the library's seal.
describe("signOutHoldsIssues, with `refused`", () => {
  const sessionCookie = sealed;
  const getToken = reader;
  const proxy = (sayEnded: (req: Request) => boolean | Promise<boolean>) => async (cookie: string) => {
    const req = new Request("https://hub.example/projects", { headers: { cookie, "sec-fetch-mode": "navigate" } });
    return signedOutResponse(req, { sayEnded: await sayEnded(req) }).headers.get("location");
  };
  const withProxy = (sayEnded: Parameters<typeof proxy>[0], cookie = sessionCookie): SignOutWiring => ({ ...hub(), refused: { signInAddress: proxy(sayEnded), sessionCookie: cookie } });
  const asked = async (req: Request) => !(await signedOutHere(req, { getToken: getToken as never, secret: "s" }));

  it("finds nothing in a proxy that asks signedOutHere, and checks nothing without `refused`", async () => {
    expect(await signOutHoldsIssues(withProxy(asked))).toEqual([]);
    expect(await signOutHoldsIssues(hub())).toEqual([]);
  });
  it("a proxy that always says ended: a person who signed out is told their session has ended", async () => {
    await only(withProxy(() => true), /just signed out is told "Your session has ended".*signedOutHere\(req, \{ getToken, secret \}\)/);
  });
  it("a file of the hub's own that goes by the marker alone, or opens no cookie", async () => {
    const markerOnly = (req: Request) => !req.headers.get("cookie")?.includes("sequel.signed-out-at=");
    const issues = await signOutHoldsIssues(withProxy(markerOnly));
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatch(/signed in after this browser's last Sign Out/);
    expect(issues[1]).toMatch(/can't be opened is taken for one this browser signed out of/);
  });
  it("never passes without checking: a proxy that never says ended, a cookie it does not take, or no address", async () => {
    await only(withProxy(() => false), /was not checked: the proxy passes no `sayEnded`/);
    await only(withProxy(asked, () => "theme=dark"), /was not checked/);
    await only({ ...hub(), refused: { signInAddress: () => null, sessionCookie } }, /gave no sign-in address/);
  });
  it("the first checks still come first: an unwrapped callback is the one issue", async () => {
    await only({ ...hub({ wrapped: false }), refused: { signInAddress: proxy(asked), sessionCookie } }, /not wrapped in holdSignOut/);
  });
});

// v0.62.1: a hub cannot pin and believe the leftover of a held Sign Out is dealt with.
describe("signOutHoldsIssues, and the leftover of a held Sign Out", () => {
  const signInAddress = async (cookie: string) => {
    const req = new Request("https://hub.example/projects", { headers: { cookie, "sec-fetch-mode": "navigate" } });
    return signedOutResponse(req, { sayEnded: !(await signedOutHere(req, { getToken: reader as never, secret: "s" })) }).headers.get("location");
  };
  const refused = { signInAddress, sessionCookie: sealed };

  it("a route that was not given `leftover` is an issue, with `refused` or without", async () => {
    await only(hub({ leftover: null }), /was not given `leftover`.*getToken, secret, recordEnded.*At the v0\.62\.1 pin/);
    await only({ ...hub({ leftover: null }), refused }, /was not given `leftover`/);
  });
  it("so is a POST of the hub's own around the route's, which hides whether it was", async () => {
    const { POST, ...rest } = hub();
    await only({ ...rest, POST: (req) => POST(req) }, /export its POST as it is/);
  });
  it("a secret or a reader that does not open the hub's own cookie", async () => {
    await only({ ...hub({ leftover: { ...LEFTOVER, getToken: async () => null } }), refused }, /still changes this browser's cookies.*does not open the hub's own session cookie/);
    await only({ ...hub({ leftover: { ...LEFTOVER, secret: undefined } }), refused }, /does not open the hub's own session cookie/);
  });
  it("the hub's cookie under another name, which the library's reader does not open: whichever message comes names that cause", async () => {
    const renamed = (claims: Record<string, unknown>) => sealed(claims).replace("authjs.session-token=", "next-auth.session-token=");
    const cause = /a name the library's reader does not open \(it opens authjs\.session-token, with or without __Secure-\).*keep the library's own/;
    // The proxy asks with the same reader, so what a refused person is told goes wrong first.
    await only({ ...hub(), refused: { signInAddress, sessionCookie: renamed } }, cause);
    // A proxy that reads the cookie by itself gets past that, and the route's leftover is what is left.
    const byItself = (cookie: string) => signInAddress(cookie.replace("next-auth.session-token=", "authjs.session-token="));
    await only({ ...hub(), refused: { signInAddress: byItself, sessionCookie: renamed } }, new RegExp(`still changes this browser's cookies.*${cause.source}`));
    // A name of the hub's own, which the proxy's answer does not take for a session at all.
    for (const name of ["hub.session-token", "__Secure-hub.session"]) {
      const own = (claims: Record<string, unknown>) => sealed(claims).replace("authjs.session-token=", `${name}=`);
      await only({ ...hub(), refused: { signInAddress, sessionCookie: own } }, new RegExp(`was not checked.*${cause.source}`));
    }
  });
  it("a route that changes nothing for a session still live", async () => {
    const { POST, ...rest } = hub();
    const never = Object.assign((req: Request) => (req.url.includes("page-went") ? new Response(null, { status: 204 }) : POST(req)), { [TAKES_LEFTOVER]: true });
    await only({ ...rest, POST: never, refused }, /leaves a session that is still live signed in/);
  });
});
