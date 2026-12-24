import { describe, expect, it } from "vitest";
import { holdSignOut, signOutRoute, type HoldSignOutOptions } from "../session/policy";
import { signOutHoldsIssues, type SignOutWiring } from "../testing/sign-out";

type Args = { token: Record<string, unknown>; account?: object | null; profile?: { email?: string; oid?: string } };

// A hub in miniature: a cookie store in place of next/headers, and the three wirings.
function hub({ readCookie, wrapped = true, session = "lax", marker = "lax", own = ({ token }: Args) => token as Args["token"] | null }: {
  readCookie?: HoldSignOutOptions["readCookie"]; wrapped?: boolean; session?: string; marker?: "lax" | "none"; own?: (a: Args) => Args["token"] | null;
} = {}): SignOutWiring {
  let store: Record<string, string> = {};
  return {
    config: {
      callbacks: { jwt: wrapped ? holdSignOut({ readCookie: readCookie ?? (async (n) => store[n]), onError: () => {} }, own) : own },
      cookies: { sessionToken: { options: { sameSite: session } } },
    },
    POST: signOutRoute({ endSession: async () => undefined, cookieSameSite: marker }).POST,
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
