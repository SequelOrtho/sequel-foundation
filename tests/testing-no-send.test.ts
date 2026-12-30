import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CHECK_ENV_FILES, noSend } from "../testing/no-send.mjs";

// The browser check sends nothing (DESIGN-CONVENTIONS §8). Every name and value
// here is made up; every env file is written to a temporary folder.
const MADE_UP = "made-up-value-7f3a";
const LISTS = { off: { MESSAGE_MODE: "off" }, blank: ["PROVIDER_TOKEN", "ALERT_URL"], prefixes: ["PROVIDER_"], quiet: ["DIRECTORY_ID", "PROVIDER_REGION"] };
const sends = noSend(LISTS);
const ALL_OFF = { MESSAGE_MODE: "off", PROVIDER_TOKEN: "", ALERT_URL: "", DIRECTORY_ID: "", PROVIDER_REGION: "" };

const dirs: string[] = [];
function dirWith(files: Record<string, string> = {}) {
  const dir = mkdtempSync(join(tmpdir(), "no-send-"));
  dirs.push(dir);
  writeFileSync(join(dir, "package.json"), "{}");
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  return dir;
}
const refuses = (text: string) => sends.refusal({}, dirWith({ ".env": text })) !== null;
const inEnv = (env: Record<string, string | undefined>) => sends.refusal(env, dirWith());
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("the environment a check's server gets", () => {
  it("has each mode switch at its safe word and every other listed name defined and empty", () => {
    expect(sends.env).toEqual(ALL_OFF);
  });

  it("puts them last, over whatever the caller passes, and keeps the rest", () => {
    const given = { MESSAGE_MODE: "live", PROVIDER_TOKEN: MADE_UP, ALERT_URL: MADE_UP, DIRECTORY_ID: MADE_UP, PORT: "3100" };
    expect(sends.withEnv(given)).toEqual({ ...ALL_OFF, PORT: "3100" });
    expect(given.PROVIDER_TOKEN).toBe(MADE_UP);
  });

  it("blanks a name known by its prefix alone, and a listed name in another letter case", () => {
    const env = sends.withEnv({ PROVIDER_NEW_KEY: MADE_UP, provider_token: MADE_UP, Message_Mode: "live", MY_PROVIDER_KEY: "kept" });
    expect(env).toEqual({ ...ALL_OFF, PROVIDER_NEW_KEY: "", provider_token: "", Message_Mode: "off", MY_PROVIDER_KEY: "kept" });
  });

  it("takes a stand-in value for a quiet name only", () => {
    expect(sends.withEnv({}, { DIRECTORY_ID: "stand-in" })).toEqual({ ...ALL_OFF, DIRECTORY_ID: "stand-in" });
    for (const name of ["MESSAGE_MODE", "PROVIDER_TOKEN", "PROVIDER_NEW_KEY", "PORT"]) expect(() => sends.withEnv({}, { [name]: MADE_UP }), name).toThrow(`${name} is not on it`);
  });
});

describe("the check refuses to start: the environment", () => {
  it("nothing found: null", () => {
    expect(inEnv({})).toBeNull();
    expect(inEnv({ ...ALL_OFF, PATH: "/usr/bin", MY_PROVIDER_KEY: MADE_UP })).toBeNull();
    expect(inEnv({ PROVIDER_TOKEN: undefined, MESSAGE_MODE: undefined })).toBeNull();
  });

  it.each(["PROVIDER_TOKEN", "ALERT_URL", "PROVIDER_NEW_KEY", "provider_token"])("%s with a value: named, with where, and never the value", (name) => {
    const message = inEnv({ [name]: MADE_UP });
    expect(message).toContain(`${name} (in the environment)`);
    expect(message).not.toContain(MADE_UP);
  });

  it("a value of spaces alone is a value", () => {
    expect(inEnv({ PROVIDER_TOKEN: " " })).toContain("PROVIDER_TOKEN");
  });

  it("a mode switch: empty and the safe word pass, spaces and letter case aside; anything else, a typo too, does not", () => {
    for (const word of ["", "  ", "off", "OFF", " Off "]) expect(inEnv({ MESSAGE_MODE: word }), JSON.stringify(word)).toBeNull();
    for (const word of ["live", "of", "off.", "false", "0"]) expect(inEnv({ MESSAGE_MODE: word }), word).toContain("MESSAGE_MODE (in the environment)");
  });

  it("a quiet name never refuses, in the environment or a file, under a prefix or not", () => {
    const text = `DIRECTORY_ID=${MADE_UP}\nPROVIDER_REGION=${MADE_UP}\n`;
    expect(sends.refusal({ DIRECTORY_ID: MADE_UP, PROVIDER_REGION: MADE_UP }, dirWith({ ".env": text, ".env.local": `${text}# a\u2028` }))).toBeNull();
  });
});

describe("the check refuses to start: the env files", () => {
  it("reads the eight files Next's loader can read in any mode", () => {
    expect([...CHECK_ENV_FILES]).toEqual([".env", ".env.local", ".env.production", ".env.production.local", ".env.development", ".env.development.local", ".env.test", ".env.test.local"]);
  });

  it.each([".env", ".env.local", ".env.production", ".env.production.local", ".env.development", ".env.development.local", ".env.test", ".env.test.local"])("%s: names the file, never the value or the folder", (file) => {
    for (const [name, value] of [["PROVIDER_TOKEN", MADE_UP], ["PROVIDER_NEW_KEY", MADE_UP], ["MESSAGE_MODE", MADE_UP]]) {
      const dir = dirWith({ [file]: `# made up\nOTHER=1\n${name}=${value}\n` });
      const message = sends.refusal({}, dir);
      expect(message).toContain(`${name} (in ${file})`);
      expect(message).not.toContain(MADE_UP);
      expect(message).not.toContain(dir);
    }
    expect(sends.refusal({}, dirWith({ [file]: "MESSAGE_MODE=off\nPROVIDER_TOKEN=\nPROVIDER_NEW_KEY=''\nALERT_URL=\"\" # none\n" }))).toBeNull();
  });

  it("names everything it finds, once for each place", () => {
    const dir = dirWith({ ".env": `PROVIDER_TOKEN=a\nPROVIDER_TOKEN=b\n`, ".env.local": "MESSAGE_MODE=live" });
    expect(sends.refusal({ PROVIDER_TOKEN: MADE_UP }, dir)).toContain(": PROVIDER_TOKEN (in the environment), PROVIDER_TOKEN (in .env), MESSAGE_MODE (in .env.local). ");
  });

  it("needs the app's own folder: a wrong one throws and is not read as clean", () => {
    expect(() => sends.refusal({}, join(dirWith(), "none"))).toThrow("needs the app's own folder");
    expect(() => sends.refusal({}, undefined as unknown as string)).toThrow();
    // A folder that exists and is not the app's (the config's, say, when it stands in a subfolder) holds no env file.
    const app = dirWith({ ".env.local": "PROVIDER_TOKEN=live" });
    mkdirSync(join(app, "e2e"));
    expect(() => sends.refusal({}, join(app, "e2e"))).toThrow("the one with its package.json");
    expect(sends.refusal({}, app)).toContain("PROVIDER_TOKEN (in .env.local)");
  });

  it("passes over a folder with an env file's name, as the loader does", () => {
    const dir = dirWith();
    mkdirSync(join(dir, ".env"));
    expect(sends.refusal({}, dir)).toBeNull();
  });

  it.each([
    "PROVIDER_TOKEN=x", "  PROVIDER_TOKEN = x", "export PROVIDER_TOKEN=x", "\uFEFFPROVIDER_TOKEN=x", "PROVIDER_TOKEN: x", 'PROVIDER_TOKEN="x"', "PROVIDER_TOKEN='x' # note",
    'PROVIDER_TOKEN="', 'PROVIDER_TOKEN=" "', 'PROVIDER_TOKEN="" x', 'PROVIDER_TOKEN="#"', "PROVIDER_TOKEN=$OTHER", "A=1\r\nPROVIDER_TOKEN=x\r\nB=2", "A=1\rPROVIDER_TOKEN=x", "provider_token=x",
  ])("on one line, refuses %j", (text) => {
    expect(refuses(text)).toBe(true);
  });

  it.each([
    'PROVIDER_TOKEN=\n"x"', "PROVIDER_TOKEN=\r\n'x'", "PROVIDER_TOKEN=\n\n`x`", 'PROVIDER_TOKEN= # c\n"x"', "PROVIDER_TOKEN\n=x", "export PROVIDER_TOKEN\n\n= x", "PROVIDER_TOKEN\n: x", 'PROVIDER_TOKEN\n=\n"x"',
    "PROVIDER_TOKEN:\nx", "PROVIDER_TOKEN:\r\nx", "PROVIDER_TOKEN:\nOTHER=1", "export\nPROVIDER_TOKEN=x",
  ])("across lines, refuses %j", (text) => {
    expect(refuses(text)).toBe(true);
  });

  it.each([
    "", "PROVIDER_TOKEN", "PROVIDER_TOKEN=", "PROVIDER_TOKEN=   ", 'PROVIDER_TOKEN=""', "PROVIDER_TOKEN='' # none", "PROVIDER_TOKEN= # none", "# PROVIDER_TOKEN=x", "MY_PROVIDER_TOKEN=x", "ALERT_URL_OLD=x", "OTHER=PROVIDER_TOKEN=x",
    "PROVIDER_TOKEN=\nOTHER=1", "PROVIDER_TOKEN=\nexport OTHER=1", "PROVIDER_TOKEN=\nOTHER: 1", "PROVIDER_TOKEN=\n# c", 'PROVIDER_TOKEN=""\n"x"', "PROVIDER_TOKEN\nOTHER=1", "PROVIDER_TOKEN:\n# c", "PROVIDER_TOKEN:\n", 'OTHER=\n"x"',
  ])("passes %j", (text) => {
    expect(refuses(text)).toBe(false);
  });

  it("a mode switch in a file: the safe word passes however it is written, and every assignment of it counts", () => {
    for (const text of ["MESSAGE_MODE=off", "MESSAGE_MODE=OFF", 'MESSAGE_MODE="off" # c', "MESSAGE_MODE=off#c", "MESSAGE_MODE: off", "export MESSAGE_MODE=' off '", "MESSAGE_MODE\n=off", 'MESSAGE_MODE=\n"off"', "MESSAGE_MODE:\noff", "MESSAGE_MODE="]) expect(refuses(text), JSON.stringify(text)).toBe(false);
    for (const text of ["MESSAGE_MODE=of", 'MESSAGE_MODE="off', 'MESSAGE_MODE="off" x', "MESSAGE_MODE=off x", "MESSAGE_MODE=off\nMESSAGE_MODE=live", "MESSAGE_MODE=live\nMESSAGE_MODE=off", "MESSAGE_MODE:\nMESSAGE_MODE=off", "MESSAGE_MODE=\n'live'"]) expect(refuses(text), JSON.stringify(text)).toBe(true);
  });

  it("a file that holds U+2028 or U+2029 is refused wherever it names a setting, whatever the line says", () => {
    for (const sep of ["\u2028", "\u2029"]) {
      for (const text of [`# c${sep}PROVIDER_TOKEN=x`, `PROVIDER_TOKEN=${sep}x`, `PROVIDER_TOKEN=${sep}OTHER=1`, `OTHER=1${sep}\n# PROVIDER_TOKEN=`, `MESSAGE_MODE=off${sep}`, `# c${sep}PROVIDER_NEW_KEY=x`]) expect(refuses(text), JSON.stringify(text)).toBe(true);
      expect(refuses(`OTHER=1${sep}\nMORE=2`)).toBe(false);
    }
  });
});

describe("what a refused run is told", () => {
  const unset = (names: string) => `Unset ${names} for this run (in the shell: \`unset <NAME>\`; in a file: comment out each line that gives one a value`;
  const SEPARATOR = "holds an invisible line or paragraph separator character (U+2028 or U+2029, which a paste from a web page can carry), and such a file is refused whenever it names one of these settings, even on a commented-out or empty line.";

  it("a setting with a value", () => {
    expect(inEnv({ PROVIDER_TOKEN: MADE_UP })).toBe(`The browser check did not start, because a setting that can switch a real send on has a value, and the servers it starts must never be able to send anything: PROVIDER_TOKEN (in the environment). ${unset("PROVIDER_TOKEN")}). Then start the check again.`);
  });

  it("several settings: each is named once, wherever it was found", () => {
    const message = sends.refusal({ PROVIDER_TOKEN: MADE_UP, ALERT_URL: MADE_UP }, dirWith({ ".env": `PROVIDER_TOKEN=${MADE_UP}` }));
    expect(message).toContain(`${unset("PROVIDER_TOKEN, ALERT_URL")}).`);
    expect(message).not.toContain(MADE_UP);
  });

  it("a mode switch: its safe word is offered too", () => {
    expect(inEnv({ MESSAGE_MODE: MADE_UP })).toBe(`The browser check did not start, because a setting that can switch a real send on has a value, and the servers it starts must never be able to send anything: MESSAGE_MODE (in the environment). ${unset("MESSAGE_MODE")}; MESSAGE_MODE may be "off" instead). Then start the check again.`);
  });

  it("only an invisible separator character: says that and what clears it, not advice that would clear nothing", () => {
    expect(sends.refusal({}, dirWith({ ".env.local": `# a\u2028b\n# PROVIDER_TOKEN=${MADE_UP}` }))).toBe(
      `The browser check did not start, because a setting that can switch a real send on is named in a file that holds an invisible separator character, and the servers it starts must never be able to send anything: PROVIDER_TOKEN (in .env.local, a file that holds an invisible separator character). .env.local ${SEPARATOR} In .env.local, delete that character, or every mention of each setting listed above. Then start the check again.`,
    );
  });

  it("a value in such a file: no advice that is refused again when it is followed", () => {
    for (const [name, word] of [["PROVIDER_TOKEN", ""], ["MESSAGE_MODE", "off"]]) {
      const message = sends.refusal({}, dirWith({ ".env": `# a\u2028\n${name}=${MADE_UP}` }));
      expect(message).toContain(`${name} (in .env, a file that holds an invisible separator character). .env ${SEPARATOR} In .env, where a setting also has a value, delete every mention of each setting listed above, or delete that character and comment out each line that gives one a value. Then start the check again.`);
      expect(message).not.toContain("Unset ");
      expect(message).not.toContain("instead");
      // What the message does not offer, and why: each alone is refused again.
      expect(refuses(`# a\u2028\n# ${name}=${MADE_UP}`), "the line commented out").toBe(true);
      expect(refuses(`# a\u2028\n${name}=${word}`), "the safe value").toBe(true);
      expect(refuses(`# a\n${name}=${MADE_UP}`), "the character deleted").toBe(true);
      // What it does offer.
      expect(refuses("# a\u2028\n"), "every mention deleted").toBe(false);
      expect(refuses(`# a\n# ${name}=${MADE_UP}`), "the character deleted and the line commented out").toBe(false);
    }
  });

  it("a file that gives one setting a value and only names another: every listed setting has to go, not just the one with a value", () => {
    const file = (...lines: string[]) => ["# a\u2028", ...lines].join("\n");
    const message = sends.refusal({}, dirWith({ ".env": file(`PROVIDER_TOKEN=${MADE_UP}`, "# ALERT_URL=") }));
    expect(message).toContain("PROVIDER_TOKEN (in .env, a file");
    expect(message).toContain("ALERT_URL (in .env, a file");
    expect(message).toContain("delete every mention of each setting listed above");
    expect(refuses(file("# ALERT_URL=")), "only the one with a value deleted").toBe(true);
    expect(refuses(file()), "both deleted").toBe(false);
    expect(refuses(`# a\n# PROVIDER_TOKEN=${MADE_UP}\n# ALERT_URL=`), "the character deleted and the line commented out").toBe(false);
  });

  it("each cause gets its own advice, and each file its own", () => {
    const all = sends.refusal({ MESSAGE_MODE: MADE_UP }, dirWith({ ".env": `# a\u2028\nPROVIDER_TOKEN=${MADE_UP}`, ".env.local": "# ALERT_URL\u2029" }));
    expect(all).toContain("has a value, or such a setting is named in a file that holds an invisible separator character, and the servers");
    expect(all).toContain(`${unset("MESSAGE_MODE")}; MESSAGE_MODE may be "off" instead). .env and .env.local hold an invisible`);
    expect(all).toContain("In .env.local, delete that character, or every mention of each setting listed above. In .env, where a setting also has a value, delete every mention of each setting listed above, or delete that character and comment out each line that gives one a value. Then start the check again.");
    expect(all).not.toContain(MADE_UP);
  });

  it("a word in such a file that only starts like a setting may be part of a value: it is not repeated", () => {
    const message = sends.refusal({}, dirWith({ ".env": `OTHER=\u2028PROVIDER_${MADE_UP}` }));
    expect(message).toContain("a name starting PROVIDER_ (in .env, a file");
    expect(message).not.toContain(MADE_UP);
  });
});

describe("a list that would switch a lock off without a word is refused", () => {
  it.each([
    [{ blank: ["A"], blanks: ["B"] }, '"blanks" is not one of its lists'],
    [{ blank: "PROVIDER_TOKEN" }, "blank takes an array"],
    // Written like the other three it would hold no name, and both locks would pass the switch by.
    [{ off: ["MESSAGE_MODE"] }, "off takes an object"],
    [{ off: "MESSAGE_MODE", blank: ["A"] }, "off takes an object"],
    [{ off: new Map([["MESSAGE_MODE", "off"]]), blank: ["A"] }, "off takes an object"],
    [{ off: null, blank: ["A"] }, "off takes an object"],
    [{ off: true, blank: ["A"] }, "off takes an object"],
    [{ prefixes: ["PROVIDER_*"] }, '"PROVIDER_*" is not a setting\'s name'],
    [{ prefixes: [""] }, "is not a setting's name"],
    [{ off: { MODE: "" } }, "MODE needs the word that switches it off"],
    [{ blank: ["A"], quiet: ["a"] }, "a is listed twice"],
    [{ quiet: ["DIRECTORY_ID"] }, "no setting that can switch a send on"],
    [{}, "no setting that can switch a send on"],
  ])("%j", (lists, why) => {
    expect(() => noSend(lists as never)).toThrow(why);
  });

  it("each kind works alone", () => {
    expect(noSend({ off: { MODE: "dry" } }).refusal({ MODE: "Dry" }, dirWith())).toBeNull();
    expect(noSend({ blank: ["A"] }).env).toEqual({ A: "" });
    expect(noSend({ prefixes: ["A_"] }).refusal({ A_B: "x" }, dirWith())).toContain("A_B");
  });
});

describe("the package", () => {
  it("exports the helper, plain JavaScript that imports only Node's own modules", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.exports["./testing/no-send"]).toEqual({ types: "./testing/no-send.d.mts", default: "./testing/no-send.mjs" });
    const imports = [...readFileSync("testing/no-send.mjs", "utf8").matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]);
    expect(imports).toEqual(["node:fs", "node:path"]);
  });

  it("ships matching JS and types", async () => {
    const runtime = Object.keys(await import("../testing/no-send.mjs")).sort();
    const declared = [...readFileSync("testing/no-send.d.mts", "utf8").matchAll(/export declare (?:const|function) (\w+)/g)].map((m) => m[1]).sort();
    expect(declared).toEqual(runtime);
  });
});
