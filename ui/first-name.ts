// The first name out of a display name, for a greeting ("Good Morning, Dana")
// on a page or in an email. Two defects this exists to end (2026-12-06): the
// Scheduler Hub's landing page took a credential for a first name ("John
// Smith, MD" greeted "MD"; found by its independent review), and the Missed
// Punch Hub's daily email split on the first space, so a directory name
// written "Smith, John" was greeted "Smith,". An engineering rule, not an
// owner ruling.
//
// Rules: an address is not a name; trailing credentials and suffixes after a
// comma are dropped ("John Smith, MD, FACS"); "Last, First" gives First; a
// leading title is skipped ("Dr. Dana Lee" gives Dana); anything unusable is
// null, and the caller greets without a name ("Welcome").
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
  "JR", "SR", "II", "III", "IV",
]);

const TITLES = new Set(["DR", "MR", "MRS", "MS", "MISS", "MX", "PROF"]);

const norm = (word: string): string => word.replace(/\./g, "").toUpperCase();
const words = (part: string): string[] => part.trim().split(/\s+/).filter(Boolean);
const hasLower = (text: string): boolean => /\p{Ll}/u.test(text);

/** Is this comma-separated part only credentials or suffixes ("MD", "PA-C, ATC", "Jr.")? */
function isCredentials(part: string, rest: string): boolean {
  const tokens = words(part);
  if (!tokens.length) return true;
  if (tokens.every((t) => CREDENTIALS.has(norm(t)))) return true;
  // An unlisted credential: short capitals after a mixed-case full name
  // ("Dana Lee, ONC"). Never when the name itself is in capitals ("SMITH, JOHN").
  return words(rest).length >= 2 && hasLower(rest) && tokens.every((t) => /^[A-Z][A-Z()/.-]{1,6}$/.test(t));
}

/**
 * "John Smith, MD" → "John"; "Smith, John" → "John"; "Dr. Dana Lee" → "Dana";
 * an address, an empty or a non-text value → null.
 */
export function firstNameOf(displayName: unknown): string | null {
  if (typeof displayName !== "string") return null;
  const name = displayName.trim();
  if (!name || name.includes("@")) return null;
  const parts = name.split(",").map((p) => p.trim());
  // Drop trailing credentials: "Smith, John, MD" → ["Smith", "John"].
  while (parts.length > 1 && isCredentials(parts[parts.length - 1], parts.slice(0, -1).join(" "))) parts.pop();
  // "Last, First": the given name follows the comma.
  const givenPart = parts.length > 1 ? parts[1] : parts[0];
  const candidates = words(givenPart);
  while (candidates.length > 1 && TITLES.has(norm(candidates[0]))) candidates.shift();
  const given = candidates[0] ?? "";
  if (!given || given.length > NAME_MAX || !/\p{L}/u.test(given)) return null;
  if (TITLES.has(norm(given)) || CREDENTIALS.has(norm(given))) return null;
  return given;
}
