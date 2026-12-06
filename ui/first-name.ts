// The first name out of a display name, for a greeting ("Good Morning, Dana")
// on a page or in an email. Two defects this exists to end (2026-12-06): the
// Scheduler Hub's landing page took a credential for a first name ("John
// Smith, MD" greeted "MD"; found by its independent review), and the Missed
// Punch Hub's daily email split on the first space, so a directory name
// written "Smith, John" was greeted "Smith,". An engineering rule, not an
// owner ruling.
//
// Rules. A wrong name is worse than none, so anything doubtful is null and
// the caller greets without a name ("Welcome"):
//   - an address is not a name;
//   - "First Last, MD, FACS": what follows the comma is credentials, so the
//     given name is the first word;
//   - "Last, First": the given name follows the comma, when the part before
//     it is one word ("Smith, John") or a surname that opens with a particle
//     ("Van Der Berg, Anna", "de la Cruz, María");
//   - a leading title is skipped ("Dr. Dana Lee" gives Dana); a title and one
//     word ("Dr. Lee") is a surname, so null;
//   - doubtful, so null: one word before the comma and only credentials after
//     ("Nguyen, Do" may be a person called Do, "Smith, MD" is not a person
//     called MD); several words before and, after, anything that is neither a
//     credential nor led by a particle surname ("Dana Lee, Omaha" is a place,
//     "Garcia Lopez, Maria" a person, "McDonald Smith, DJ" initials: the three
//     cannot be told apart); a word with a digit, a bracket or other
//     punctuation in it.
// It reads names, not accounts: "IT Helpdesk" gives "IT". A caller greets
// people only (a signed-in person's own display name), never a shared mailbox
// or a service account. Casing is kept as the directory has it.
//
// Pure, no React: `@sequel/foundation/first-name` for server and email code.

const NAME_MAX = 40;

// Compared upper-cased with dots removed.
const CREDENTIALS = new Set([
  "MD", "DO", "DPM", "DC", "DDS", "DMD", "PHD", "PSYD", "PHARMD", "MBBS",
  "PA", "PA-C", "PAC", "NP", "FNP", "FNP-C", "FNP-BC", "CNP", "DNP", "APRN", "APNP", "ARNP", "CRNA", "CNS",
  "RN", "BSN", "MSN", "LPN", "LVN", "CNA", "MA", "CMA", "RMA",
  "PT", "DPT", "MPT", "PTA", "OT", "OTD", "OTR", "OTR/L", "COTA", "ATC", "LAT", "CSCS", "OCS", "SCS",
  "RT", "RTR", "RT(R)", "FACS", "FAAOS", "FAAP", "MBA", "MHA", "MPH", "MS", "MSW", "LCSW", "CPA", "CPC", "PMP", "ESQ", "JD",
  "RD", "LD", "OD", "BS", "BA", "MT", "PE",
  "JR", "SR", "II", "III", "IV",
]);

const TITLES = new Set(["DR", "MR", "MRS", "MS", "MISS", "MX", "PROF", "REV", "FR", "SISTER", "HON", "CAPT"]);

// Words a surname of several words opens with ("Van Dyke", "de la Cruz", "St. John").
const PARTICLES = new Set(["VAN", "VON", "DE", "DEL", "DELLA", "DI", "DA", "DOS", "DAS", "DU", "LA", "LE", "EL", "AL", "BIN", "BEN", "TER", "TEN", "DEN", "DER", "ST", "SAN", "SANTA", "MAC", "MC", "O"]);

const norm = (word: string): string => word.replace(/\./g, "").toUpperCase();
const words = (part: string): string[] => part.trim().split(/\s+/).filter(Boolean);
const listed = (part: string): boolean => {
  const tokens = words(part);
  return tokens.length > 0 && tokens.every((t) => CREDENTIALS.has(norm(t)));
};
// Shaped like a credential, not a name: a digit ("PGY-2", "MS4"), three or
// more capitals ("ONC", "MSN-Ed", "DScPT"), capitals before a hyphen or a
// slash ("NP-C", "MD-PhD", "OT/L"), or a short word with a capital past its
// first letter ("DrPH", "AuD", "MEd"). "DeShawn", "McKenzie" and "Mary-Kate"
// are names. A bracketed note after a credential ("(Hand)") is passed over.
const credentialShaped = (token: string): boolean =>
  CREDENTIALS.has(norm(token)) ||
  token.startsWith("(") ||
  /\d/.test(token) ||
  (token.match(/\p{Lu}/gu)?.length ?? 0) >= 3 ||
  /^\p{Lu}+[-/]/u.test(token) ||
  (token.length <= 4 && /^\p{L}.*\p{Lu}/u.test(token) && /\p{Ll}/u.test(token));
const twoCapitals = (token: string): boolean => /^\p{Lu}\.?\p{Lu}\.?$/u.test(token);

/** A word fit to greet with: letters, with an apostrophe or a hyphen inside, two letters or more. */
function usable(word: string | undefined): string | null {
  if (!word || word.length > NAME_MAX) return null;
  if (!/^\p{L}[\p{L}\p{M}'’-]*\p{L}$/u.test(word)) return null;
  return TITLES.has(norm(word)) ? null : word;
}

/** The first word of a part, past any leading title. In a whole name, a title and a single word ("Dr. Lee") is a surname: null. */
function givenOf(part: string, whole = true): string | null {
  const tokens = words(part);
  let skipped = 0;
  while (tokens.length > 1 && TITLES.has(norm(tokens[0]))) {
    tokens.shift();
    skipped++;
  }
  if (whole && skipped > 0 && tokens.length === 1) return null;
  return usable(tokens[0]);
}

/**
 * "John Smith, MD" → "John"; "Smith, John" → "John"; "Dr. Dana Lee" → "Dana";
 * an address, an empty, a doubtful or a non-text value → null.
 */
export function firstNameOf(displayName: unknown): string | null {
  if (typeof displayName !== "string") return null;
  const name = displayName.trim();
  if (!name || name.includes("@")) return null;
  const parts = name.split(",").map((p) => p.trim());
  if (parts.some((p) => !p)) return null;
  if (parts.length === 1) {
    // A lone credential or title is not a name.
    if (words(name).length === 1 && CREDENTIALS.has(norm(name))) return null;
    return givenOf(name);
  }
  // Past two parts, the trailing ones are credentials or the name is doubtful:
  // "Smith, John, MD" → ["Smith", "John"]; "John Smith, MD, FACS" → ["John Smith", "MD"].
  while (parts.length > 2) {
    const last = parts[parts.length - 1];
    if (!words(last).every((t) => credentialShaped(t) || twoCapitals(t))) return null;
    parts.pop();
  }
  const [before, after] = parts;
  const mixedCase = /\p{Ll}/u.test(name);
  // A generational suffix on the surname ("Smith Jr., John") does not make it several words.
  const surname = words(before).filter((t, i) => i === 0 || !/^(?:JR|SR|II|III|IV)$/.test(norm(t)));
  if (surname.length === 1) {
    // "Smith, John". Only credentials after one word is doubtful.
    return listed(after) ? null : givenOf(after, false);
  }
  // Several words before the comma: a full name with credentials, or a surname of several words.
  if (listed(after)) return givenOf(before);
  const tokens = words(after);
  if (PARTICLES.has(norm(words(before)[0])) && !(mixedCase && tokens.every(credentialShaped)) && !tokens.some(twoCapitals)) return givenOf(after, false);
  if (mixedCase && tokens.every(credentialShaped)) return givenOf(before);
  return null;
}
