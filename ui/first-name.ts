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
// or a service account.
//
// Owner rulings (Mike, 2026-12-07). This rule and the Scheduler Hub's own
// answered differently on some names. The owner was shown the table
//
//   Name as stored        Shared rule greets   Scheduler's rule greets
//   Smith, TJ             TJ                   "Welcome" (no name)
//   Smith, AJ             AJ                   "Welcome"
//   Avery Jr., TJ         TJ                   "Welcome"
//   AVERY, JORDAN         JORDAN               "Welcome"
//   JORDAN AVERY          JORDAN               "Welcome"
//   Jordan Avery, M.Ed.   "Welcome"            Jordan
//   MD Anderson           MD                   "Welcome"
//
// and four numbered recommendations: "1. Greet initials: "Smith, TJ" → TJ.
// 2. Recognise dotted credentials: "Jordan Avery, M.Ed." → Jordan. 3. Never
// greet a credential as a name: "MD Anderson" → "Welcome". 4. All-capitals
// names: show them in normal case, "Good Morning, Jordan"." He answered:
// "Good with all four above except number 3.  MD Anderson should be treated
// as "Good Morning, Dr. Anderson""
//
// Four questions the build left open, as put to the owner (Mike, 2026-12-07):
// "Dr. Jordan Avery" greets Jordan; only MD and DO written first earn "Dr.";
// "Md Rahman" is a given name; capitals-only "DO NGUYEN" and "MA LIN" greet
// nobody. Answer: "All 4 are good".
//
// How each is built. Everything from here on is an engineering choice, the
// four points above excepted:
//   1. Initials. Two capitals after a one-word surname are greeted as stored
//      ("Smith, TJ", "Avery Jr., TJ"), and rule 4 leaves them in capitals.
//   2. Credentials are compared with dots, hyphens, slashes and letter case
//      removed ("M.Ed.", "Ph.D", "Pharm.D.", "PA-C", "OTR/L"), and a word
//      with a dot inside it that is not two initials ("Au.D.") is shaped
//      like one.
//   3. `greetingNameOf` gives "Dr. <Surname>" for a physician credential
//      written first; `firstNameOf` gives null for it ("Dr. Anderson" is not
//      a first name, and hubs use `firstNameOf` for more than the band).
//        - The leading words that count: MD and DO in capitals, dotted or
//          not ("MD", "M.D.", "DO", "D.O."), and the title "Dr" / "Dr.".
//          "Do Nguyen" and "Md Rahman" are written as names and stay names.
//          A record all in capitals cannot tell DO from Do, so "DO NGUYEN"
//          greets nobody ("D.O. NGUYEN" is Dr. Nguyen).
//        - Any other credential first ("RN Smith", "PA-C Hale", "JD Smith")
//          is not "Dr." and greets nobody.
//        - One word follows: the surname ("MD Anderson", "Dr. Lee", "MD
//          McAllister", "MD O'Brien"). Several words follow: a surname only
//          when every word but the last is a lower-case particle ("MD de la
//          Cruz"); "MD Van Dyke" and "MD Jordan Avery" cannot be told apart,
//          so nobody. After "Dr." several words are still read first name
//          first ("Dr. Jordan Avery" greets Jordan, as before), unless the
//          first is a particle in any case ("Dr. Van Dyke", "DR. DE LA
//          CRUZ"): a surname, nobody.
//        - A title or MD / DO, one word, then an undotted credential that is
//          also a surname with no comma ("DR. JORDAN MA", "Dr. Lee DO") is a
//          first name and surname or a surname and a degree: nobody.
//        - After a comma, a credential first ("Smith, MD John", "SMITH, PA-C
//          JANE", "Smith, NP-C Jane", "Smith, CRNP Jane") greets nobody
//          (v0.46.1; the Scheduler Hub's property test found it greeting
//          "MD"): see `credentialAfterComma`. Capitals cannot tell DO, MA or
//          PA from Do, Ma or Pa, so "KIM, DO HYUN" greets nobody; "Kim, Do
//          Hyun" greets Do. A surname that opens with a lower-case particle
//          ("de la Cruz, RN") is no first name. "Van Dyke, MD" still greets
//          Van, as "Van Morrison, MD" must: a known limit.
//        - Capitals-only "MD RAHMAN" is read as the credential (Dr. Rahman),
//          as "MD ANDERSON" is; the given name is known only as "Md".
//        - Credentials may trail ("MD Anderson, FACS", "Dr. Lee Jr."). A
//          trailing credential alone still means the first name ("Jordan
//          Avery, MD" greets Jordan, never "Dr. Avery").
//   4. A name all in capitals is shown in normal case ("AVERY, JORDAN" →
//      Jordan, "MARY-ANN" → Mary-Ann, "D'ARCY" → D'Arcy).
//        - "All in capitals" is the display name with its listed credentials
//          and titles set aside: no lower-case letter is left ("JORDAN AVERY,
//          PhD" counts). A name with any lower-case letter is never re-cased
//          ("McKenna", "DeShawn" and "Smith, TJ" stay as stored).
//        - Initials stay in capitals: a word with no vowel (a, e, i, o, u, y:
//          "TJ", "JRT"), and a two-letter word unless it is on a short list
//          of two-letter given names ("LEE, JO" → Jo, "LEE, AL" → Al; "SMITH,
//          AJ" stays AJ). Two letters with a vowel off the list cannot be
//          told, and capitals as stored are never a wrong name.
//        - A word that opens "MC" has a capital this rule cannot place
//          ("MCKENZIE", "MD MCALLISTER"): nobody. Other inner capitals are
//          lost ("DESHAWN" → Deshawn, "MACDONALD" → Macdonald).
//
// A title, then one credential, after the comma (v0.46.4; owner, Mike,
// 2026-12-08, asked "The hub now handles one odd name shape itself (a title,
// then one credential, after the comma). The lasting fix belongs in the
// shared package every hub uses. Make it there too?": "Yes, fix it in the
// shared package"). Until then the rule passed over the title and took the
// one word left for a first name without asking whether it was a credential:
// "Avery, Dr. MD" greeted "MD", "Avery, Dr. RN" "RN", "Avery, Mr. Jr" "Jr"
// (found by the Scheduler Hub's property test; that hub answered for the
// shape itself until this release). What the shape is greeted with is his
// ruling for that hub the same day. Asked whether a record written "Surname,
// Dr. MD" should read "Welcome" or something like "Good Morning, Dr.
// Surname": "Good morning Dr. Surname preferred". Then, to four numbered
// questions, "1-yes,2-no,3-yes,4-yes": (1) a surname of several words is
// greeted too ("Van Dyke, Dr. MD" is Dr. Van Dyke), so everything before the
// comma is the surname and "Jordan Avery, Dr. MD" reads "Dr. Jordan Avery";
// (2) with several titles the first stays ("Avery, Prof. Dr. PhD" is Prof.
// Avery); (3) the record's own title is used whatever the credential ("Avery,
// Dr. RN" is Dr. Avery); (4) a generational suffix is dropped ("Avery Jr.,
// Dr. MD" is Dr. Avery). `greetingNameOf` gives that; `firstNameOf` gives
// null ("Dr. Avery" is not a first name). Engineering choices, not rulings:
//   - the shape: the part after the first comma is one or more listed titles
//     and then exactly one word, a listed credential or suffix written as one
//     ("MD", "md", "Jr"; "Kim, Dr. Do" and "Rahman, Dr. Md" are written as
//     names and stay names). Anything else is answered as before;
//   - "MS" in capitals with no dot is read as the degree, not the title, so
//     "Jordan Avery, MS RN" still greets Jordan and is never "Ms. Jordan
//     Avery", and "Avery, MS RN" greets nobody, both as before (the Scheduler
//     Hub's guard read it as the title; "Ms.", "Ms" and "ms" are the title).
//     Beside another title it is passed over ("Avery, Dr. MS MD" is Dr. Avery);
//   - each title is shown in one spelling ("DR", "dr." and "Dr" read "Dr.";
//     "Miss" and "Sister" take no dot);
//   - the surname is one to four words, 40 characters at most, each shaped
//     like a name or "St." before another word, none a title and none written
//     as a credential or suffix; several words end in a word that is not a
//     particle ("de la, Dr. MD" names nobody); words are shown as stored, and
//     a surname all in capitals in normal case word by word ("DE LA CRUZ" is
//     De La Cruz: capitals cannot say which words were particles);
//   - anything unsure greets nobody: no surname, a credential or title among
//     its words, five words or more, capitals mixed with other words ("Van
//     DYKE"), an "MC…" in capitals, or a later part that is not credentials.
//
// Pure, no React: `@sequel/foundation/first-name` for server and email code.

const NAME_MAX = 40;

// Compared upper-cased with dots, hyphens and slashes removed (`norm`). The
// Scheduler Hub's list is merged in (2026-12-07): MEd, EdD, DrPH were new.
const norm = (word: string): string => word.replace(/[.\-/]/g, "").toUpperCase();
const CREDENTIALS = new Set([
  "MD", "DO", "DPM", "DC", "DDS", "DMD", "PHD", "PSYD", "PHARMD", "MBBS",
  "PA", "PA-C", "PAC", "NP", "FNP", "FNP-C", "FNP-BC", "CNP", "DNP", "APRN", "APNP", "ARNP", "CRNA", "CNS",
  "RN", "BSN", "MSN", "LPN", "LVN", "CNA", "MA", "CMA", "RMA",
  "PT", "DPT", "MPT", "PTA", "OT", "OTD", "OTR", "OTR/L", "COTA", "ATC", "LAT", "CSCS", "OCS", "SCS",
  "RT", "RTR", "RT(R)", "FACS", "FAAOS", "FAAP", "MBA", "MHA", "MPH", "MS", "MSW", "LCSW", "CPA", "CPC", "PMP", "ESQ", "JD",
  "RD", "LD", "OD", "BS", "BA", "MT", "PE", "MED", "EDD", "DRPH",
  "JR", "SR", "II", "III", "IV",
].map(norm));
// Never a given name, however they are written.
const SUFFIXES = new Set(["JR", "SR", "II", "III", "IV", "ESQ"]);
// A physician's credential: written first, the greeting is "Dr. <Surname>".
const PHYSICIAN = new Set(["MD", "DO"]);
// Two-letter given names, for a record all in capitals ("LEE, JO" → Jo).
const SHORT_GIVEN = new Set(["AL", "BO", "CY", "DO", "ED", "JO", "KY", "LI", "LU", "MA", "MO", "TY", "VI", "YU"]);

const TITLES = new Set(["DR", "MR", "MRS", "MS", "MISS", "MX", "PROF", "REV", "FR", "SISTER", "HON", "CAPT"]);

// Words a surname of several words opens with ("Van Dyke", "de la Cruz", "St. John").
const PARTICLES = new Set(["VAN", "VON", "DE", "DEL", "DELLA", "DI", "DA", "DOS", "DAS", "DU", "LA", "LE", "EL", "AL", "BIN", "BEN", "TER", "TEN", "DEN", "DER", "ST", "SAN", "SANTA", "MAC", "MC", "O"]);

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
  (/\p{L}\.\p{L}/u.test(token) && !twoCapitals(token)) ||
  (token.length <= 4 && /^\p{L}.*\p{Lu}/u.test(token) && /\p{Ll}/u.test(token));
function twoCapitals(token: string): boolean {
  return /^\p{Lu}\.?\p{Lu}\.?$/u.test(token);
}
// A listed credential written as one, not as a name: "DO", "D.O.", "do" and
// "Jr" are credentials, "Do" and "Ma" (a capital, then lower case) are names.
const writtenAsCredential = (token: string): boolean => {
  const n = norm(token);
  return CREDENTIALS.has(n) && (SUFFIXES.has(n) || !/^\p{Lu}\p{Ll}+$/u.test(token));
};
// Credentials that are also surnames, when written without dots.
const SURNAME_LIKE = new Set(["MA", "DO", "PA", "BA", "LAT", "PE", "OD", "OT"]);
// Two words, the second written as a credential that is also a surname, no
// comma before it: "JORDAN MA" may be a name or a surname and a degree.
const doubtfulPair = (tokens: string[]): boolean =>
  tokens.length === 2 && writtenAsCredential(tokens[1]) && SURNAME_LIKE.has(tokens[1].toUpperCase());
// After the comma ("Smith, MD John", "SMITH, PA-C JANE", "Smith, NP-C"): is the
// first word a credential, not a given name? A listed credential counts when
// more words follow (alone, `listed` has caught it before this is asked). One shaped like a credential counts too: a digit ("MS4"), two
// or more capitals and a short tail with no vowel after a hyphen or a slash
// ("NP-C", "RN-BC", "MD-PhD", "OTR/L"; "MARY-ANN", "MARY-JO", "MIN-JI" and
// "J-P" are names), a dot inside ("Au.D."), or three or more capitals
// with no vowel ("CRNP", "CNM", "MSPT") when more words follow or the record
// has lower case ("SMITH, JRT" alone stays initials; "Smith, JOHN" a name).
// Capitals cannot tell DO or MA from Do or Ma, so "KIM, DO HYUN" greets
// nobody, as "DO NGUYEN" does.
const credentialAfterComma = (tokens: string[], mixedCase: boolean): boolean => {
  const first = tokens[0];
  if (!first) return false;
  if (tokens.length > 1 && writtenAsCredential(first)) return true;
  if (/\d/.test(first) || /^\p{Lu}{2,5}[-/](?:[^\P{Lu}AEIOUY]{1,3}|\p{Lu}\p{Ll}\p{Lu})$/u.test(first)) return true;
  if (/\p{L}\.\p{L}/u.test(first) && !twoCapitals(first)) return true;
  const consonants = /^\p{Lu}{3,}$/u.test(first) && !/[AEIOUY]/.test(first.normalize("NFD"));
  return consonants && (tokens.length > 1 || mixedCase);
};
const lowerParticle = (token: string): boolean => !/\p{Lu}/u.test(token) && PARTICLES.has(norm(token));

/** Is the name all in capitals, its listed credentials and titles set aside? */
function allCapitals(name: string): boolean {
  const tokens = name.split(/[\s,]+/).filter((t) => t && !CREDENTIALS.has(norm(t)) && !TITLES.has(norm(t)));
  return tokens.some((t) => /\p{Lu}/u.test(t)) && !tokens.some((t) => /\p{Ll}/u.test(t));
}

/** A word as the greeting shows it: as stored, or in normal case out of a record all in capitals. Null when the capitals cannot be placed. */
function shown(word: string, capitals: boolean, surname = false): string | null {
  if (!capitals) return word;
  const bare = word.replace(/['’-]/g, "");
  if (/\p{Ll}/u.test(bare) || !/\p{Lu}/u.test(bare)) return word;
  // Initials stay as stored. A surname is never initials ("DR. NG" → Ng).
  if (surname ? false : bare.length === 2 ? !SHORT_GIVEN.has(bare) : !/[AEIOUY]/.test(bare.normalize("NFD"))) return word;
  if (/^MC\p{Lu}{2}/u.test(bare)) return null;
  return word.toLowerCase().replace(/(^|['’-])(\p{Ll})/gu, (_, mark: string, letter: string) => mark + letter.toUpperCase());
}

/** A word fit to greet with: letters, with an apostrophe or a hyphen inside, two letters or more. */
function usable(word: string | undefined): string | null {
  if (!word || word.length > NAME_MAX) return null;
  if (!/^\p{L}[\p{L}\p{M}'’-]*\p{L}$/u.test(word)) return null;
  return TITLES.has(norm(word)) ? null : word;
}

/**
 * The first word of a part, past any leading title. In a whole name: trailing
 * credentials are set aside, a title and a single word ("Dr. Lee") or a title
 * and a particle surname ("Dr. de la Cruz") is a surname, and a credential
 * written first ("MD Anderson", "RN Smith") is not a name: null.
 */
function givenOf(part: string, whole = true, mixedCase = false): string | null {
  const tokens = words(part);
  let skipped = 0;
  while (tokens.length > 1 && TITLES.has(norm(tokens[0]))) {
    tokens.shift();
    skipped++;
  }
  if (whole) {
    // A title, one word, then a credential that is also a surname ("DR. JORDAN
    // MA", "Dr. Lee DO"): first name and surname, or surname and credential.
    if (skipped > 0 && doubtfulPair(tokens)) return null;
    while (tokens.length > 1 && writtenAsCredential(tokens[tokens.length - 1])) tokens.pop();
    // After a title, a particle in any case opens a surname ("Dr. Van Dyke",
    // "DR. DE LA CRUZ"), never a first name.
    if (skipped > 0 && (tokens.length === 1 || PARTICLES.has(norm(tokens[0])))) return null;
    if (writtenAsCredential(tokens[0])) return null;
    // A surname that opens with a lower-case particle ("de la Cruz, RN") is no
    // first name. A record with no capital at all ("ben smith") is read as before.
    if (lowerParticle(tokens[0]) && /\p{Lu}/u.test(part)) return null;
  } else if (credentialAfterComma(tokens, mixedCase)) {
    return null;
  }
  return usable(tokens[0]);
}

/**
 * "John Smith, MD" → "John"; "Smith, John" → "John"; "Dr. Dana Lee" → "Dana";
 * "SMITH, JOHN" → "John"; "Smith, TJ" → "TJ"; "MD Anderson", an address, an
 * empty, a doubtful or a non-text value → null.
 */
export function firstNameOf(displayName: unknown): string | null {
  // A title, then one credential, after the comma: no first name is written there.
  if (titleThenCredentialAfterComma(displayName)) return null;
  const word = storedFirstNameOf(displayName);
  return word === null ? null : shown(word, allCapitals(displayName as string));
}

/**
 * The surname to greet as "Dr.": a physician credential or the title "Dr."
 * written first, then a surname ("MD Anderson", "D.O. Lee", "Dr. Lee", "MD de
 * la Cruz"), with nothing but credentials after it. Null for anything else.
 */
function doctorSurnameOf(displayName: unknown): string | null {
  if (typeof displayName !== "string") return null;
  const name = displayName.trim();
  if (!name || name.includes("@")) return null;
  const parts = name.split(",").map((p) => p.trim());
  if (parts.some((p) => !p) || !parts.slice(1).every(listed)) return null;
  const [lead, ...rest] = words(parts[0]);
  const capitals = allCapitals(name);
  const credential = norm(lead);
  const physician =
    PHYSICIAN.has(credential) && !/\p{Ll}/u.test(lead) && !(credential === "DO" && capitals && !lead.includes("."));
  // The title as written ("Dr", "Dr."), never initials ("D.R. Smith").
  if (!/^dr\.?$/i.test(lead) && !physician) return null;
  if (doubtfulPair(rest)) return null;
  while (rest.length > 1 && writtenAsCredential(rest[rest.length - 1])) rest.pop();
  const last = rest[rest.length - 1];
  if (!usable(last) || writtenAsCredential(last)) return null;
  if (capitals) return rest.length === 1 ? shown(last, true, true) : null;
  if (!/^\p{Lu}/u.test(last) || !rest.slice(0, -1).every(lowerParticle)) return null;
  return rest.join(" ");
}

// How each listed title is shown in a greeting, whatever its case or dot in the record.
const TITLE_SHOWN: Readonly<Record<string, string>> = {
  DR: "Dr.", MR: "Mr.", MRS: "Mrs.", MS: "Ms.", MISS: "Miss", MX: "Mx.", PROF: "Prof.", REV: "Rev.", FR: "Fr.", SISTER: "Sister", HON: "Hon.", CAPT: "Capt.",
};
// The most words a surname before the comma may have (a trailing generational suffix aside).
const SURNAME_WORDS_MAX = 4;
// Words that join a surname but never end one ("de la Cruz", "van der Berg").
// Not PARTICLES above, which lists what a surname may OPEN with ("Mac", "O").
const SURNAME_JOINERS = new Set(["de", "la", "le", "van", "von", "der", "den", "del", "della", "di", "da", "du", "dos", "das", "ten", "ter", "bin", "ibn", "al", "el", "st"]);
// "MS" in capitals with no dot is the degree, not the title ("Jordan Avery, MS RN").
const degreeMs = (token: string): boolean => token === "MS";

/**
 * Is this display name "…, <title(s)> <one credential>" ("Avery, Dr. MD",
 * "Avery, Mr. Jr")? True only when the part after the first comma is one or
 * more titles and then exactly one word, a listed credential or suffix
 * written as one ("Kim, Dr. Do" is a person called Do), and at least one of
 * the titles is not the degree "MS" (with "MS" alone before it, the part is
 * credentials and is read as it always was).
 */
function titleThenCredentialAfterComma(displayName: unknown): displayName is string {
  if (typeof displayName !== "string") return false;
  const parts = displayName.split(",");
  if (parts.length < 2) return false;
  const tokens = words(parts[1]);
  let titled = false;
  while (tokens.length > 1 && TITLES.has(norm(tokens[0]))) {
    if (!degreeMs(tokens[0])) titled = true;
    tokens.shift();
  }
  return titled && tokens.length === 1 && writtenAsCredential(tokens[0]);
}

/**
 * "Dr. Avery" for "Avery, Dr. MD", "Dr. Van Dyke" for "Van Dyke, Dr. MD": the
 * record's first title and everything before the comma as the surname (owner
 * rulings, 2026-12-08). Null when the surname cannot be read with confidence.
 */
function titledSurnameOf(displayName: string): string | null {
  const [before, after, ...later] = displayName.split(",");
  // A further part ("…, FACS") is credentials or the record is doubtful.
  if (!later.every(listed)) return null;
  // The first title, the degree "MS" passed over ("Avery, MS Dr. MD" is Dr. Avery).
  const title = TITLE_SHOWN[norm(words(after).find((t) => !degreeMs(t)) ?? "")];
  const surname = words(before);
  // A generational suffix at the end is set aside ("Avery Jr." is Avery).
  while (surname.length > 1 && SUFFIXES.has(norm(surname[surname.length - 1]))) surname.pop();
  if (!title || surname.length < 1 || surname.length > SURNAME_WORDS_MAX || surname.join(" ").length > NAME_MAX) return null;
  const bare = (word: string) => word.replace(/['’.-]/g, "");
  for (const [i, word] of surname.entries()) {
    // "St." is the one dotted word, and only before another word.
    if (/^st\.$/i.test(word)) {
      if (i === surname.length - 1) return null;
      continue;
    }
    if (!/^\p{L}[\p{L}'’-]*\p{L}$/u.test(word) || bare(word).length < 2) return null;
    if (TITLES.has(norm(word)) || writtenAsCredential(word)) return null;
  }
  // Several words end in a name, not a particle ("de la" names nobody).
  if (surname.length > 1 && SURNAME_JOINERS.has(bare(surname[surname.length - 1]).toLowerCase())) return null;
  const capitals = surname.filter((word) => !/\p{Ll}/u.test(word) && /\p{Lu}/u.test(word)).length;
  if (capitals === 0) return `${title} ${surname.join(" ")}`;
  // Capitals and other words mixed ("Van DYKE", "TJ Avery"): initials or a name, it cannot be said.
  if (capitals !== surname.length) return null;
  // All in capitals: normal case word by word; "MC…" has a capital that cannot be placed.
  if (surname.some((word) => /^MC\p{Lu}{2}/u.test(bare(word)))) return null;
  return `${title} ${surname.map((word) => word.toLowerCase().replace(/(^|['’-])(\p{Ll})/gu, (_, mark: string, letter: string) => mark + letter.toUpperCase())).join(" ")}`;
}

/**
 * The words that follow "Good Morning, ": "Dr. Anderson" for a physician
 * credential written first ("MD Anderson", owner ruling 2026-12-07), the
 * record's title and surname for a title and one credential after the comma
 * ("Avery, Dr. MD" → "Dr. Avery", owner rulings 2026-12-08), else the first
 * name (`firstNameOf`), else null and the caller greets "Welcome".
 */
export function greetingNameOf(displayName: unknown): string | null {
  if (titleThenCredentialAfterComma(displayName)) return titledSurnameOf(displayName);
  const surname = doctorSurnameOf(displayName);
  return surname ? `Dr. ${surname}` : firstNameOf(displayName);
}

/** The first name as the directory has it, before rule 4's casing. */
function storedFirstNameOf(displayName: unknown): string | null {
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
    return listed(after) ? null : givenOf(after, false, mixedCase);
  }
  // Several words before the comma: a full name with credentials, or a surname of several words.
  if (listed(after)) return givenOf(before);
  const tokens = words(after);
  if (PARTICLES.has(norm(words(before)[0])) && !(mixedCase && tokens.every(credentialShaped)) && !tokens.some(twoCapitals)) return givenOf(after, false, mixedCase);
  if (mixedCase && tokens.every(credentialShaped)) return givenOf(before);
  return null;
}
