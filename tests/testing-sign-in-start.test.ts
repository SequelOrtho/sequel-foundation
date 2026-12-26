import { describe, expect, it } from "vitest";
import { signInStartRoute } from "../session/policy";
import { signInStartIssues, type SignInStartWiring } from "../testing/sign-in-start";

// A hub in miniature. `Auth` answers as the library's does in raw mode; the
// check was also run by hand over the real library (docs/claude/lessons-learned-s40.md, v0.55.0).
type Config = { provider: string; authorize: string; home?: string; fixed?: boolean; trustHost?: boolean };
const library = {
  raw: Symbol("raw"),
  skipCSRFCheck: Symbol("skip"),
  Auth: async (req: Request, config: never) => {
    const { provider, authorize, home, fixed, trustHost } = config as Config;
    const url = new URL(req.url);
    if (!trustHost) return Response.json({ message: "There was a problem with the server configuration." }, { status: 500 });
    // Not a throw: the library answers with its own error page.
    const failed = Response.redirect(`${url.origin}/api/auth/error?error=Configuration`);
    if (!url.pathname.endsWith(`/signin/${provider}`)) return failed;
    // A provider whose address is written in the config asks nobody for it.
    const answer = fixed ? Response.json({ authorization_endpoint: `${authorize}/authorize` }) : await fetch(`${authorize}/.well-known/openid-configuration`).catch(() => null);
    if (!answer) return failed;
    const list = (await answer.json()) as { authorization_endpoint: string };
    const back = new URL(home ?? String((await req.formData()).get("callbackUrl")), url.origin).href;
    return {
      redirect: `${list.authorization_endpoint}?redirect_uri=${encodeURIComponent(`${url.origin}/api/auth/callback/${provider}`)}`,
      cookies: [{ name: "authjs.state", value: "x" }, { name: "__Secure-authjs.callback-url", value: back }],
    };
  },
};
const PAGE = `// A plain form, never "use server"
export default function Page() {
  return <form className="mt-8" method="post" action={SIGN_IN_START_PATH}><input type="hidden" name={CALLBACK_URL_FIELD} value={back} /><Button>Sign In</Button></form>;
}`;
const OLD = `export default function Page() {
  return <form action={async () => { "use server"; await signIn("idp", { redirectTo: back }); }}><Button>Sign In</Button></form>;
}`;
const at = (source: string, path = "app/auth/signin/page.tsx") => ({ path, source });

function hub(over: Partial<SignInStartWiring> & { provider?: string; fallback?: string } = {}): SignInStartWiring {
  let signIn: Parameters<SignInStartWiring["setSignIn"]>[0];
  const { provider = "idp", ...rest } = over;
  return {
    config: { provider: "idp", authorize: "https://login.idp.test/t" },
    library,
    POST: signInStartRoute({ signIn: (...args) => signIn(...args), provider, fallback: over.fallback, onError: () => {} }).POST,
    setSignIn: (fn) => void (signIn = fn),
    files: [at(PAGE)],
    ...rest,
  };
}
const only = async (w: SignInStartWiring, ...words: RegExp[]) => {
  const issues = await signInStartIssues(w);
  expect(issues).toHaveLength(words.length);
  words.forEach((word, i) => expect(issues[i]).toMatch(word));
};

describe("signInStartIssues", () => {
  it("finds nothing in a hub that is wired, whatever its front door, and leaves fetch as it was", async () => {
    const before = globalThis.fetch;
    const log = console.error;
    expect(await signInStartIssues(hub())).toEqual([]);
    expect(await signInStartIssues(hub({ fallback: "/projects" }))).toEqual([]);
    expect(await signInStartIssues(hub({ files: [at(PAGE.replace("{SIGN_IN_START_PATH}", '"/auth/signin/start"').replace("{CALLBACK_URL_FIELD}", '"callbackUrl"'))] }))).toEqual([]);
    expect(globalThis.fetch).toBe(before);
    expect(console.error).toBe(log);
  });

  it("the button is still a Server Action, inline, in a file of its own, or in a component", async () => {
    await only(hub({ files: [at(OLD)] }), /page\.tsx holds a Server Action/, /No form posts/);
    await only(hub({ files: [at(PAGE), at(`'use server';\nexport async function go() {}`, "app/auth/signin/actions.ts")] }), /actions\.ts holds a Server Action/);
    await only(hub({ files: [at(PAGE), at(OLD, "components/SignInCard.tsx")] }), /SignInCard\.tsx holds a Server Action/);
  });
  it("a Server Action that is not a sign-in, and words in a comment, are left alone", async () => {
    expect(await signInStartIssues(hub({ files: [at(PAGE), at(`"use server";\nexport async function save() {}`, "app/things/actions.ts"), at(`/* signIn with "use server" */ const a = "https://x.test"; // "use server"`, "app/auth/x.ts")] }))).toEqual([]);
  });
  it("an allowed file needs a reason, and an entry nothing needs is reported", async () => {
    const files = [at(PAGE), at(OLD, "app/auth/other/page.tsx")];
    expect(await signInStartIssues(hub({ files, allow: { "app/auth/other/page.tsx": "a second provider, moved next" } }))).toEqual([]);
    await only(hub({ files, allow: { "app/auth/other/page.tsx": " " } }), /gives no reason/);
    await only(hub({ allow: { "app/auth/other/page.tsx": "gone" } }), /no longer needed/);
  });
  it("a form that would post nowhere useful", async () => {
    await only(hub({ files: [at(PAGE.replace(' method="post"', ""))] }), /no method="post"/);
    await only(hub({ files: [at(PAGE.replace("{CALLBACK_URL_FIELD}", '"next"'))] }), /does not carry the page/);
  });
  const FIELD = "<input type=\"hidden\" name={CALLBACK_URL_FIELD} value={back} />";
  const withField = (field: string) => hub({ files: [at(PAGE.replace(FIELD, field))] });
  it.each(["", 'value=""', "value=''", 'value=" "', 'value={""}', "value={``}", "value={ `` }", "value={undefined}", "value={ undefined }", "value={null}", "value={}", "value", "data-value={back}", 'title="value={back}"'])(
    "a callback field that is plainly empty is reported: %j",
    async (value) => {
      expect(PAGE).toContain(FIELD);
      for (const tag of ["input", "Input"]) {
        await only(withField(`<${tag} type="hidden" name={CALLBACK_URL_FIELD} ${value} />`), /input has no value/);
        await only(withField(`<${tag} ${value} name="callbackUrl" type="hidden" />`), /input has no value/);
      }
    },
  );
  it.each([
    "defaultValue={back}",
    'value="/projects"',
    "value={a > b ? back : '/'}",
    "value={a < b ? back : '/'}",
    "value={`${back}`}",
    "value={undefined ?? back}",
    "value={pick({ to: back, note: '}' })}",
    "onChange={() => {}} value={back}",
    "{...field}", // it can't tell what is in it, and says so in its doc comment
  ])("a callback field with something in it passes, whatever comes first and whoever draws it: %j", async (value) => {
    for (const tag of ["input", "Input", "ui.Input"]) {
      expect(await signInStartIssues(withField(`<${tag} type="hidden" name={CALLBACK_URL_FIELD} ${value} />`))).toEqual([]);
      expect(await signInStartIssues(withField(`<${tag} ${value} name={"callbackUrl"} type="hidden"></${tag}>`))).toEqual([]);
    }
  });
  it("another field's value does not stand in for the callback field's", async () => {
    await only(withField(`<input name={CALLBACK_URL_FIELD} /><Input name="other" value={back} />`), /input has no value/);
    await only(withField(`<Input name="other" value={CALLBACK_URL_FIELD} />`), /does not carry the page/);
  });

  it("the route names a provider the config does not have", async () => {
    await only(hub({ provider: "other" }), /does not lead to the identity provider; it answered 303 \/auth\/signin\?callbackUrl=.*error=Configuration/);
  });
  it("the person would land elsewhere", async () => {
    const config = { provider: "idp", authorize: "https://login.idp.test/t", home: "/" };
    await only(hub({ config }), /would land on "https:\/\/hub\.example\/", not the page asked for/);
    await only({ ...hub(), fallback: "/projects" }, /Asked to come back to another site.*"https:\/\/hub\.example\/", not on "https:\/\/hub\.example\/projects"/);
  });

  it("a provider whose address is written in the config: nothing is fetched, so only a library that will not begin can show a failed start", async () => {
    const config = { provider: "idp", authorize: "https://login.idp.test/t", fixed: true };
    expect(await signInStartIssues(hub({ config }))).toEqual([]);
    expect(await signInStartIssues(hub({ config, fallback: "/projects" }))).toEqual([]);
  });

  type Go = Parameters<SignInStartWiring["setSignIn"]>[0];
  const own = (route: (go: Go, req: Request) => Promise<Response>, over: Parameters<typeof hub>[0] = {}) => {
    let signIn: Go;
    return hub({ ...over, setSignIn: (fn) => void (signIn = fn), POST: (req) => route(signIn, req) });
  };
  const posted = async (req: Request) => {
    const back = String((await req.formData()).get("callbackUrl"));
    return back.startsWith("/") ? back : "/";
  };
  it("a route of the hub's own that takes every press, answers 307, throws, or never signs in", async () => {
    const to = (status: number) => async (go: Go, req: Request) => new Response(null, { status, headers: { location: String(await go("idp", { redirectTo: await posted(req), redirect: false })) } });
    const down = /can't be reached the person must be back/;
    await only(own(to(303)), /by Sec-Fetch-Site\) starts/, /by Origin alone\) starts/, down);
    await only(own(to(307)), /must be answered 303/, /by Sec-Fetch-Site\) starts/, /by Origin alone\) starts/, down);
    await only(own(async (go, req) => { await go("idp", { redirectTo: await posted(req) }); return new Response(); }), /must be answered 303.*an error \(NEXT_REDIRECT\)/, /does not lead/, /by Sec/, /by Origin/, down);
    await only(own(async () => new Response(null, { status: 303 })), /never reached the hub's signIn \(it answered 303 and no address\)/);
  });
  it("a route that follows whatever address the library gives, with either kind of provider", async () => {
    const follows = async (go: Go, req: Request) => {
      const back = await posted(req);
      const foreign = req.headers.get("sec-fetch-site") === "cross-site" || !String(req.headers.get("origin")).includes("hub.example");
      const location = foreign ? "/auth/signin" : String(await go("idp", { redirectTo: back, redirect: false }));
      return new Response(null, { status: 303, headers: { location } });
    };
    await only(own(follows), /can't be reached the person must be back.*\/api\/auth\/error\?error=Configuration/);
    await only(own(follows, { config: { provider: "idp", authorize: "https://login.idp.test/t", fixed: true } }), /library can't start a sign-in the person must be back.*\/api\/auth\/signin\/idp\?/);
  });
  it("a route that refuses the hub's own page where the browser sends no Sec-Fetch-Site, or refuses with a dead end", async () => {
    const strict = own(async (go, req) => {
      if (req.headers.get("sec-fetch-site") !== "same-origin") return new Response("no", { status: 403 });
      return new Response(null, { status: 303, headers: { location: String(await go("idp", { redirectTo: await posted(req), redirect: false })) } });
    });
    await only(strict, /sends no Sec-Fetch-Site is refused; it answered 403/, /must show the sign-in page/, /must show the sign-in page/, /can't be reached/);
  });
});
