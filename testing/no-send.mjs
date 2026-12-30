// The browser check sends nothing (DESIGN-CONVENTIONS §8).
//
// An app's browser check starts real servers of the app. Playwright hands the
// developer's environment to a `webServer` before its own `env`, `spawn` with
// `...process.env` does the same, and `next start` reads `.env*` files for
// every name that is not defined. So on a machine that holds live settings the
// check would run with sending on. Two locks, both kept:
//   1. every server the check starts gets each send setting switched off, last
//      (a defined value, the empty one included, is not replaced from a file);
//   2. the check refuses to start while such a setting has a value.
//
//   // e2e/no-send.ts
//   import { noSend } from "@sequel/foundation/testing/no-send";
//   export const sends = noSend({
//     off: { MESSAGE_MODE: "off" },
//     blank: ["PROVIDER_TOKEN", "PROVIDER_FROM"],
//     prefixes: ["PROVIDER_"],
//     quiet: ["DIRECTORY_ID", "DIRECTORY_SECRET"],
//   });
//
//   // playwright.config.ts, before defineConfig
//   const refusal = sends.refusal(process.env, __dirname);
//   if (refusal) throw new Error(refusal);
//   …
//   webServer: { …, env: sends.withEnv({ DATABASE_URL, AUTH_SECRET }) },
//
//   // a server a check starts for itself
//   spawn("npx", […], { env: sends.withEnv({ ...process.env, PORT }) });
//
// The env-file reading is a text pattern, not Next's loader, and it leans to
// refusing. A value is read only to class it: it is never kept, returned or
// put in a message.
//
// Shipped as plain JavaScript (no-send.mjs + no-send.d.mts), like browser.mjs,
// so Playwright can load it from node_modules. Edit both files together.

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/**
 * The env files Next's loader can read in an app's folder, in any mode. More
 * than `next start` reads by default (the first four), on purpose.
 */
export const CHECK_ENV_FILES = [
  ".env",
  ".env.local",
  ".env.production",
  ".env.production.local",
  ".env.development",
  ".env.development.local",
  ".env.test",
  ".env.test.local",
];

const SEPARATORS = /[\u2028\u2029]/g;
const holdsSeparator = (text) => text.search(SEPARATORS) !== -1;

/** A line that assigns a name: `NAME=…`, `NAME: …`, with or without `export`. `\s` takes a byte-order mark too. */
const ASSIGNS = /^\s*(?:export\s+)?([\w.-]+)\s*(?:=|:(?=\s|$))(.*)$/;
/** A line that is a name and nothing else. */
const NAME_ALONE = /^\s*(?:export\s+)?([\w.-]+)\s*$/;
/** A line that looks like an assignment of its own, whatever follows the mark. */
const LOOKS_ASSIGNED = /^\s*(?:export\s+)?[\w.-]+\s*[=:]/;

/** What stands after the mark: a whole pair of quotes taken off, or the text up to a `#`. */
function readValue(rest) {
  const quoted = /^\s*(["'`])((?:(?!\1).)*)\1\s*(?:#.*)?$/.exec(rest);
  if (quoted) return { value: quoted[2], quoted: true };
  return { value: rest.replace(/#.*$/, "").trim(), quoted: false };
}

/**
 * Every name a .env file's text gives a value, with that value. Line by line,
 * and across lines where the loader's grammar can cross them:
 * - a name alone on a line, and the next non-blank line starting with `=` or
 *   `:`: the value follows that mark;
 * - `NAME=` with nothing, or only a comment, after it: the next non-blank line
 *   is the value, unless it is a comment or an assignment of its own;
 * - `NAME:` ending its line: the next non-blank line is the value, an
 *   assignment included, unless it is a comment.
 */
function assignmentsIn(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const nextFrom = (i) => {
    for (let at = i + 1; at < lines.length; at += 1) if (lines[at].trim() !== "") return at;
    return -1;
  };
  const found = [];
  lines.forEach((line, i) => {
    let at = i;
    let name;
    let rest;
    let colon = false;
    const assigned = ASSIGNS.exec(line);
    if (assigned) {
      [, name, rest] = assigned;
      colon = /:\s*$/.test(line) && rest.trim() === "";
    } else {
      const alone = NAME_ALONE.exec(line);
      at = nextFrom(i);
      const mark = at === -1 ? "" : lines[at].trim();
      if (!alone || !/^[=:]/.test(mark)) return;
      name = alone[1];
      rest = mark.slice(1);
    }
    let read = readValue(rest);
    if (read.value === "" && !read.quoted) {
      const next = nextFrom(at);
      const line = next === -1 ? "" : lines[next].trim();
      if (line !== "" && !line.startsWith("#") && (colon || !LOOKS_ASSIGNED.test(line))) read = readValue(line);
    }
    found.push({ name, value: read.value });
  });
  return found;
}

/** Every mistake here would switch a lock off without a word, so each is refused. */
function checkLists({ off = {}, blank = [], prefixes = [], quiet = [], ...unknown }) {
  const fail = (why) => {
    throw new Error(`noSend: ${why}`);
  };
  const [stray] = Object.keys(unknown);
  if (stray !== undefined) fail(`"${stray}" is not one of its lists (off, blank, prefixes, quiet)`);
  // Written like the other three (`off: ["MODE"]`) it would hold no name at all, and no lock would look for the switch.
  if (Object.prototype.toString.call(off) !== "[object Object]") fail('off takes an object, each mode switch with the word that switches it off: { MESSAGE_MODE: "off" }');
  for (const [list, names] of Object.entries({ blank, prefixes, quiet })) if (!Array.isArray(names)) fail(`${list} takes an array of names`);
  const names = [...Object.keys(off), ...blank, ...quiet];
  for (const name of [...names, ...prefixes]) if (typeof name !== "string" || !/^[\w.-]+$/.test(name)) fail(`"${name}" is not a setting's name`);
  const seen = new Set();
  for (const name of names) {
    if (seen.has(name.toUpperCase())) fail(`${name} is listed twice`);
    seen.add(name.toUpperCase());
  }
  for (const [name, word] of Object.entries(off)) if (typeof word !== "string" || word.trim() === "") fail(`${name} needs the word that switches it off`);
  if (Object.keys(off).length + blank.length + prefixes.length === 0) fail("it was given no setting that can switch a send on");
  return { off, blank, prefixes, quiet };
}

/**
 * The two locks for one app's list of settings (DESIGN-CONVENTIONS §8 "The
 * browser check sends nothing"). See no-send.d.mts for each list.
 */
export function noSend(lists) {
  const { off, blank, prefixes, quiet } = checkLists(lists);
  const env = Object.freeze({ ...off, ...Object.fromEntries([...blank, ...quiet].map((name) => [name, ""])) });
  // Letter case is ignored when a name is looked for: on Windows it does not tell two settings apart.
  const listed = new Map(Object.keys(env).map((name) => [name.toUpperCase(), name]));
  const quietNames = new Set(quiet);
  const prefixOf = (name) => prefixes.find((prefix) => name.toUpperCase().startsWith(prefix.toUpperCase()));

  /** The setting `name` stands for: `{ name, prefix, quiet, word }`, or null when the app did not list it. */
  const settingOf = (name) => {
    const known = listed.get(name.toUpperCase());
    if (known !== undefined) return { name: known, quiet: quietNames.has(known), word: Object.hasOwn(off, known) ? off[known] : undefined };
    const prefix = prefixOf(name);
    return prefix === undefined ? null : { name, prefix, quiet: false };
  };
  /** Could this value switch a send on? For an `off` name, anything but nothing or its safe word, a typo included. */
  const canSend = (setting, value) => {
    if (setting === null || setting.quiet) return false;
    if (setting.word === undefined) return value !== "";
    const read = value.trim().toLowerCase();
    return read !== "" && read !== setting.word.trim().toLowerCase();
  };

  function withEnv(given, standIns = {}) {
    for (const name of Object.keys(standIns)) if (!quietNames.has(name)) throw new Error(`noSend: a stand-in value is for a name on the quiet list, and ${name} is not on it`);
    const result = { ...given };
    for (const name of Object.keys(result)) {
      const setting = settingOf(name);
      if (setting) result[name] = setting.word ?? "";
    }
    return { ...result, ...env, ...standIns };
  }

  function refusal(given, dir) {
    // Another folder holds no env file and would read as clean.
    if (!statSync(join(dir, "package.json"), { throwIfNoEntry: false })?.isFile()) throw new Error("noSend: refusal(env, dir) needs the app's own folder, the one with its package.json, where `next start` reads the env files");
    const found = [];
    // `value`: does it have one, or is it only named in a file that holds a separator?
    const add = (name, where, { word, separator = false, value = true }) => {
      if (!found.some((f) => f.name === name && f.where === where)) found.push({ name, where, word, separator, value });
    };
    for (const [name, value] of Object.entries(given)) {
      const setting = settingOf(name);
      if (canSend(setting, value ?? "")) add(name, "the environment", { word: setting.word });
    }
    for (const file of CHECK_ENV_FILES) {
      const path = join(dir, file);
      const stat = statSync(path, { throwIfNoEntry: false });
      if (!stat || stat.isDirectory()) continue;
      const text = readFileSync(path, "utf8");
      const separator = holdsSeparator(text);
      const valued = new Set();
      for (const { name, value } of assignmentsIn(text.replace(SEPARATORS, ""))) {
        const setting = settingOf(name);
        if (!canSend(setting, value)) continue;
        valued.add(name);
        add(name, file, { word: setting.word, separator });
      }
      if (!separator) continue;
      // The loader ends a line at U+2028 and U+2029 in some places and not in others, and this pattern does not
      // follow it: such a file is refused wherever it names a setting. A word that only starts like one could be part
      // of a value, so a prefix is named as a prefix.
      for (const name of text.match(/[\w.-]+/g) ?? []) {
        const setting = settingOf(name);
        if (!setting || setting.quiet || valued.has(name)) continue;
        add(setting.prefix === undefined ? name : `a name starting ${setting.prefix}`, file, { separator, value: false });
      }
    }
    return found.length === 0 ? null : refusalText(found);
  }

  return { env, withEnv, refusal };
}

/** Names and places only. */
function refusalText(found) {
  const list = found.map(({ name, where, separator }) => `${name} (in ${where}${separator ? ", a file that holds an invisible separator character" : ""})`).join(", ");
  const valued = found.filter((f) => f.value);
  // In a file that holds a separator, commenting the line out or setting the safe word clears nothing by itself.
  const plain = valued.filter((f) => !f.separator);
  const words = [...new Map(plain.filter((f) => f.word !== undefined).map((f) => [f.name, f.word]))];
  const files = [...new Set(found.filter((f) => f.separator).map((f) => f.where))];
  const withValue = files.filter((file) => valued.some((f) => f.where === file));
  const named = files.filter((file) => !withValue.includes(file));
  const reasons = [
    ...(valued.length > 0 ? ["a setting that can switch a real send on has a value"] : []),
    ...(files.length > 0 ? [`${valued.length > 0 ? "such a setting" : "a setting that can switch a real send on"} is named in a file that holds an invisible separator character`] : []),
  ].join(", or ");
  const steps = [];
  if (plain.length > 0) {
    const safe = words.map(([name, word]) => `${name} may be "${word}" instead`).join("; ");
    const names = [...new Set(plain.map((f) => f.name))].join(", ");
    steps.push(`Unset ${names} for this run (in the shell: \`unset <NAME>\`; in a file: comment out each line that gives one a value${safe && `; ${safe}`}).`);
  }
  if (files.length > 0) {
    steps.push(
      `${files.join(" and ")} ${files.length === 1 ? "holds" : "hold"} an invisible line or paragraph separator character (U+2028 or U+2029, which a paste from a web page can carry), and such a file is refused whenever it names one of these settings, even on a commented-out or empty line.`,
    );
  }
  if (named.length > 0) steps.push(`In ${named.join(" and ")}, delete that character, or every mention of each setting listed above.`);
  if (withValue.length > 0) steps.push(`In ${withValue.join(" and ")}, where a setting also has a value, delete every mention of each setting listed above, or delete that character and comment out each line that gives one a value.`);
  return `The browser check did not start, because ${reasons}, and the servers it starts must never be able to send anything: ${list}. ${steps.join(" ")} Then start the check again.`;
}
