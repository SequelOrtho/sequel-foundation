import { describe, expect, it } from "vitest";
import { signOutWaitIssues } from "../testing/sign-out";

// What a hub's source can say about "Sign Out waits for a save" (v0.58.3).

const layout = (inner: string) => ({ path: "app/layout.tsx", source: `export default function Layout() { return <body>${inner}</body>; }` });
const right = layout(`<SessionWatch idleTimeoutSeconds={3600} /><SignOutForm>{email}</SignOutForm>`);

describe("signOutWaitIssues", () => {
  it("says nothing of a hub that renders both, as every hub does at the pin", () => {
    expect(signOutWaitIssues([right])).toEqual([]);
  });

  it("names a hub with no SignOutForm", () => {
    const issues = signOutWaitIssues([layout(`<SessionWatch /><form method="post" action="/auth/sign-out"><button>Sign Out</button></form>`)]);
    expect(issues).toHaveLength(2);
    expect(issues[0]).toMatch(/No file renders SignOutForm/);
    expect(issues[1]).toMatch(/^app\/layout\.tsx: a form of the hub's own posts the sign-out/);
  });

  it.each([
    [`<form action="/auth/sign-out" method="post">`],
    [`<form method="post" action={"/auth/sign-out"}>`],
    [`<form method="post" action={SIGN_OUT_PATH}>`],
    [`<form method="post" action='/auth/sign-out/'>`],
  ])("names a second door beside the shared one: %s", (form) => {
    const issues = signOutWaitIssues([right, { path: "components\\Menu.tsx", source: `export const Menu = () => ${form}<button>Sign Out</button></form>;` }]);
    expect(issues).toEqual(["components/Menu.tsx: a form of the hub's own posts the sign-out. It does not wait for a save; use SignOutForm."]);
  });

  it("does not take the sign-in button's form, or a form to another address, for one", () => {
    const source = `<form method="post" action={SIGN_IN_START_PATH}></form><form action="/auth/sign-out-everywhere"></form><form action="/api/things"></form>`;
    expect(signOutWaitIssues([right, { path: "app/x.tsx", source }])).toEqual([]);
  });

  it("names counting turned off with nothing wrapped by hand", () => {
    const issues = signOutWaitIssues([layout(`<SessionWatch\n  idleTimeoutSeconds={3600}\n  trackSaves={false}\n/><SignOutForm />`)]);
    expect(issues).toEqual([expect.stringMatching(/^app\/layout\.tsx: SessionWatch has trackSaves=\{false\} and no file calls trackSave/)]);
  });

  it("accepts counting turned off where the hub wraps its saves itself", () => {
    const files = [layout(`<SessionWatch trackSaves={false} /><SignOutForm />`), { path: "lib/save.ts", source: `export const save = (body) => trackSave(fetch("/api/x", { method: "POST", body }));` }];
    expect(signOutWaitIssues(files)).toEqual([]);
  });

  it("names a hub with no SessionWatch and nothing wrapped, and accepts one that wraps", () => {
    expect(signOutWaitIssues([layout(`<SignOutForm />`)])).toEqual([expect.stringMatching(/No file renders SessionWatch and none calls trackSave/)]);
    expect(signOutWaitIssues([layout(`<SignOutForm />`), { path: "lib/save.ts", source: `trackSave(save())` }])).toEqual([]);
  });

  it("reads code, not comments", () => {
    const commented = layout(`{/* <SignOutForm /> was here */}`);
    expect(signOutWaitIssues([commented])[0]).toMatch(/No file renders SignOutForm/);
    const note = { path: "app/x.tsx", source: `// <SessionWatch trackSaves={false} /> turned the counting off\n// action="/auth/sign-out"\nexport const x = "https://example.org/a";` };
    expect(signOutWaitIssues([right, note])).toEqual([]);
  });

  it("is not satisfied by the helper's name in a comment, wherever the file is", () => {
    const files = [
      layout(`<SessionWatch trackSaves={false} /><SignOutForm />`),
      { path: "lib/save.ts", source: `// trackSave(save()) was tried here\n/* trackSave( */\nexport const save = () => fetch('/api/x', { method: 'POST' });` },
    ];
    expect(signOutWaitIssues(files)).toEqual([expect.stringMatching(/trackSaves=\{false\} and no file calls trackSave/)]);
  });

  it("finds a second door written with single quotes or back-quotes, in a file under lib", () => {
    for (const quote of ["'", "`"]) {
      const source = `export const Door = () => <form method='post' action=${quote}/auth/sign-out${quote}><button>Sign Out</button></form>;`;
      expect(signOutWaitIssues([right, { path: "lib/door.tsx", source }])).toEqual([expect.stringMatching(/^lib\/door\.tsx: a form of the hub's own/)]);
    }
  });

  it.each([
    [`<SignOutForm action={SIGN_OUT_PATH}>{email}</SignOutForm>`],
    [`<SignOutForm action="/auth/sign-out" />`],
    [`<SignOutForm\n  label="Log Out"\n  action={SIGN_OUT_PATH}\n/>`],
  ])("does not take the shared button's own action prop for a form of the hub's: %s", (button) => {
    expect(signOutWaitIssues([layout(`<SessionWatch />${button}`)])).toEqual([]);
  });

  it("finds a form whose action is on a later line of the tag", () => {
    const source = `export const Door = () => (\n  <form\n    method="post"\n    action="/auth/sign-out"\n  >\n    <button>Sign Out</button>\n  </form>\n);`;
    expect(signOutWaitIssues([right, { path: "app/door.tsx", source }])).toHaveLength(1);
  });

  it("a comment mark inside a string is not a comment", () => {
    const source = `const glob = "/api/*"; export const H = () => <><SessionWatch /><SignOutForm /></>; const other = "*/";`;
    expect(signOutWaitIssues([{ path: "app/h.tsx", source }])).toEqual([]);
    const second = `const a = '/* not a comment'; export const D = () => <form method="post" action="/auth/sign-out"></form>; // */`;
    expect(signOutWaitIssues([right, { path: "app/d.tsx", source: second }])).toHaveLength(1);
  });

  it("reads a block comment over several lines as a comment", () => {
    const source = `/*\n<form action="/auth/sign-out">\n<SessionWatch trackSaves={false} />\n*/\nexport const x = 1;`;
    expect(signOutWaitIssues([right, { path: "app/x.tsx", source }])).toEqual([]);
  });

  it("says nothing of what it cannot read: a setting or an action after a prop with an arrow in it", () => {
    const files = [layout(`<SessionWatch check={(res) => res.ok} trackSaves={false} /><SignOutForm />`), { path: "app/door.tsx", source: `<form onSubmit={(e) => go(e)} action="/auth/sign-out"></form>` }];
    expect(signOutWaitIssues(files)).toEqual([]);
  });

  it("keeps what follows an address on the same line", () => {
    const source = `const help = "https://example.org/help"; export const H = () => <><SessionWatch /><SignOutForm /></>;`;
    expect(signOutWaitIssues([{ path: "app/h.tsx", source }])).toEqual([]);
  });

  it("says nothing of what it cannot be sure of: a setting that is not written as {false}", () => {
    expect(signOutWaitIssues([layout(`<SessionWatch trackSaves={flag} /><SignOutForm />`)])).toEqual([]);
  });
});
