import { describe, expect, it } from "vitest";
import { firstNameOf, greetingNameOf } from "../ui/first-name";
import { firstNameOf as fromUi, greetingNameOf as greetingFromUi } from "../ui";

// The greeting's name (v0.46.0). Owner rulings (Mike, 2026-12-07), shown a
// table of names the shared rule and the Scheduler Hub's rule read
// differently and four recommendations ("1. Greet initials: "Smith, TJ" → TJ.
// 2. Recognise dotted credentials: "Jordan Avery, M.Ed." → Jordan. 3. Never
// greet a credential as a name: "MD Anderson" → "Welcome". 4. All-capitals
// names: show them in normal case, "Good Morning, Jordan"."): "Good with all
// four above except number 3.  MD Anderson should be treated as "Good
// Morning, Dr. Anderson"". Everything else here pins an engineering choice.

type Row = readonly [name: string, first: string | null, greeting: string | null];

const check = (rows: readonly Row[]) => {
  for (const [name, first, greeting] of rows) {
    expect(firstNameOf(name), `firstNameOf(${name})`).toBe(first);
    expect(greetingNameOf(name), `greetingNameOf(${name})`).toBe(greeting);
  }
};
/** The same answer from both: a first name, or nobody. */
const same = (cases: Record<string, string | null>): Row[] => Object.entries(cases).map(([name, want]) => [name, want, want] as const);

describe("the owner's table (2026-12-07)", () => {
  it("every row gives its ruled result", () => {
    check([
      ["Smith, TJ", "TJ", "TJ"], // ruling 1
      ["Smith, AJ", "AJ", "AJ"], // ruling 1
      ["Avery Jr., TJ", "TJ", "TJ"], // ruling 1
      ["AVERY, JORDAN", "Jordan", "Jordan"], // ruling 4
      ["JORDAN AVERY", "Jordan", "Jordan"], // ruling 4
      ["Jordan Avery, M.Ed.", "Jordan", "Jordan"], // ruling 2
      ["MD Anderson", null, "Dr. Anderson"], // ruling 3 as the owner changed it
    ]);
  });
});

describe("1. initials are greeted", () => {
  it("two capitals after a one-word surname, as stored, also in a record all in capitals", () => {
    check(
      same({
        "Smith, TJ": "TJ",
        "Smith, AJ": "AJ",
        "Avery Jr., TJ": "TJ",
        "Lee, DJ": "DJ",
        TJ: "TJ",
        // Rule 4 never turns initials into "Tj".
        "SMITH, TJ": "TJ",
        "SMITH, DJ": "DJ",
        "SMITH, JRT": "JRT",
        // Still doubtful: initials or a credential after several words; dotted initials; one letter.
        "McDonald Smith, DJ": null,
        "McDonald Smith, T.J.": null,
        "Smith, T.J.": null,
        "Smith, T": null,
        // A listed credential is not initials.
        "Smith, JD": null,
        "Smith, MD": null,
      }),
    );
  });
});

describe("2. dotted credentials are credentials", () => {
  it("compares with dots, hyphens, slashes and letter case removed", () => {
    for (const credential of [
      "M.Ed.", "MEd", "M.D.", "MD", "md", "Ph.D", "Ph.D.", "PhD", "D.O.", "DO", "Pharm.D.", "PharmD", "Ed.D.", "EdD", "Psy.D.", "PsyD",
      "Dr.P.H.", "DrPH", "D.P.M.", "DPM", "PA", "PA-C", "P.A.-C.", "pa-c", "NP", "APRN", "RN", "R.N.", "DPT", "PT", "OT", "OTR", "OTR/L",
      "ATC", "MBA", "M.B.A.", "Esq", "Esq.", "Jr", "Jr.", "Sr", "Sr.", "II", "III", "IV",
    ]) {
      for (const name of [`Jordan Avery, ${credential}`, `Avery, Jordan, ${credential}`, `Jordan Avery, ${credential}, MBA`, `JORDAN AVERY, ${credential}`]) {
        expect(firstNameOf(name), name).toBe("Jordan");
        expect(greetingNameOf(name), name).toBe("Jordan");
      }
      // One word, then only a credential, is still doubtful, and a credential alone is nobody.
      expect(greetingNameOf(`Avery, ${credential}`), credential).toBeNull();
      expect(greetingNameOf(credential), credential).toBeNull();
    }
  });

  it("a dotted word the list does not hold is a credential by its shape, unless it is two initials", () => {
    check(
      same({
        "Jordan Avery, Au.D.": "Jordan",
        "Jordan Avery, D.Sc.": "Jordan",
        "Jordan Avery, M.S.Ed.": "Jordan",
        "Jordan Avery, T.J.": null,
      }),
    );
  });

  it("keeps every credential the foundation knew before the merge", () => {
    for (const credential of ["DC", "DDS", "DMD", "MBBS", "FNP", "FNP-C", "FNP-BC", "CNP", "DNP", "APNP", "ARNP", "CRNA", "CNS", "BSN", "MSN", "LPN", "LVN", "CNA", "MA", "CMA", "RMA", "MPT", "PTA", "OTD", "COTA", "LAT", "CSCS", "OCS", "SCS", "RT", "RTR", "RT(R)", "FACS", "FAAOS", "FAAP", "MHA", "MPH", "MS", "MSW", "LCSW", "CPA", "CPC", "PMP", "JD", "RD", "LD", "OD", "BS", "BA", "MT", "PE", "PAC"]) {
      // All in capitals, so nothing but the list can make it a credential.
      expect(firstNameOf(`JORDAN AVERY, ${credential}`), credential).toBe("Jordan");
    }
  });
});

describe("3. a physician credential first, then a surname, greets Dr. <Surname>", () => {
  it("MD and DO in capitals, dotted or not, and the title Dr", () => {
    check([
      ["MD Anderson", null, "Dr. Anderson"],
      ["M.D. Anderson", null, "Dr. Anderson"],
      ["DO Anderson", null, "Dr. Anderson"],
      ["D.O. Anderson", null, "Dr. Anderson"],
      ["Dr. Anderson", null, "Dr. Anderson"],
      ["Dr Anderson", null, "Dr. Anderson"],
      ["dr. Anderson", null, "Dr. Anderson"],
      // Credentials may trail.
      ["MD Anderson, FACS", null, "Dr. Anderson"],
      ["MD Anderson FACS", null, "Dr. Anderson"],
      ["Dr. Lee, MD", null, "Dr. Lee"],
      ["Dr. Lee Jr.", null, "Dr. Lee"],
    ]);
  });

  // Independent read of the pull request, before merge.
  it("a title, one word, then a credential that is also a surname greets nobody", () => {
    check(
      same({
        "DR. JORDAN MA": null,
        "DR JORDAN MA": null,
        "DR. JORDAN DO": null,
        "DR. LI MA": null,
        "DR. ANNA LAT": null,
        "Dr. Jordan MA": null,
        "Dr. Lee DO": null,
        "MD JORDAN MA": null,
        "MD Anderson MA": null,
      }),
    );
    // Written as a name, or with no title, it is a name.
    check(same({ "Dr. Jordan Ma": "Jordan", "JORDAN MA": "Jordan", "MA, JORDAN": "Jordan" }));
    // A credential that is no surname still trails.
    check([["Dr. Lee MD", null, "Dr. Lee"]]);
  });

  it("after a title, a particle in any case opens a surname, never a first name", () => {
    check(
      same({
        "Dr. Van Dyke": null,
        "DR. VAN DYKE": null,
        "Dr. De La Cruz": null,
        "DR. DE LA CRUZ": null,
        "Dr. St John": null,
        "DR. DEL TORO": null,
        "Mr. Van Dyke": null,
        "Dr. Al Smith": null,
      }),
    );
    check([["Dr. de la Cruz", null, "Dr. de la Cruz"]]);
  });

  // v0.46.1: found by the Scheduler Hub's property test on the v0.46.0 pin,
  // widened by the independent read of the fix.
  it("after a comma, a credential first greets nobody", () => {
    check(
      same({
        "Smith, MD John": null,
        "Smith, RN Jane": null,
        "SMITH, PA-C JANE": null,
        "SMITH, APRN B": null,
        "SMITH, MD JOHN": null,
        "Smith, MA Lin": null,
        "Smith, MA JANE": null,
        "Smith, DO JOHN": null,
        "Van Dyke, RN Jane": null,
        "Smith, Jr John": null,
        "SMITH, III JOHN": null,
        // Shaped like a credential, on no list.
        "Smith, NP-C Jane": null,
        "SMITH, NP-C JANE": null,
        "Smith, NP-C": null,
        "Smith, CRNP Jane": null,
        "Smith, CNM Jane": null,
        "Smith, MSPT John": null,
        "SMITH, CST JANE": null,
        "Smith, MD-PhD John": null,
        "Smith, MS4 Jane": null,
        "Smith, CRNP": null,
        "Smith, CCC-SLP Jane": null,
        "SMITH, CCC-SLP JANE": null,
        "SMITH, MD-PHD JOHN": null,
        // Capitals cannot tell DO, MA or PA from Do, Ma or Pa (as "DO NGUYEN").
        "KIM, DO HYUN": null,
        "KIM, MA LIN": null,
        "SMITH, MA JANE": null,
        "XIONG, PA NHIA": null,
      }),
    );
    // A name written as a name, a title, initials, or a credential after the name is unchanged.
    check(
      same({
        "Smith, John MD": "John",
        "Smith, Dr. John": "John",
        "Smith, Do Hyun": "Do",
        "Kim, Ma Lin": "Ma",
        "Xiong, Pa Nhia": "Pa",
        "Smith, Mary-Ann": "Mary-Ann",
        "SMITH, MARY-ANN": "Mary-Ann",
        "Smith, Jean-Luc": "Jean-Luc",
        // A hyphenated given name in capitals, whatever its tail (second independent read).
        "SMITH, MARY-JO": "Mary-Jo",
        "SMITH, MARY-JO, MD": "Mary-Jo",
        "Smith, MARY-JO": "MARY-JO",
        "SMITH, PEGGY-SU": "Peggy-Su",
        "KIM, MIN-JI": "Min-Ji",
        "KIM, MIN-JI, RN": "Min-Ji",
        "PARK, JI-HO": "Ji-Ho",
        "LEE, SU-A": "Su-A",
        "CHO, EUN-JI": "Eun-Ji",
        "SMITH, JO-ANN": "Jo-Ann",
        "SMITH, J-P": "J-P",
        // In a record with lower case, a capitals or inner-capital given name
        // and more words stays a name (third independent read).
        "Smith, JOHN Lee": "JOHN",
        "Smith, JOHN M.": "JOHN",
        "Smith, ANNA Marie": "ANNA",
        "Smith, DeAn Marie": "DeAn",
        "Smith, JoEl Lee": "JoEl",
        "Kim, Su-A Lee": "Su-A",
        "Kim, Ji-A Lee": "Ji-A",
        "Kim, J-P Lee": "J-P",
        // A word that is a credential somewhere and a name here stays a name
        // (fourth independent read: Cen is a surname, Aud a given name).
        "Hansen, Aud": "Aud",
        "HANSEN, AUD MARIE": "Aud",
        "Li, Cen": "Cen",
        "Smith, JOHN": "JOHN",
        "SMITH, JRT": "JRT",
        "Smith, TJ": "TJ",
      }),
    );
  });

  it("a credential on no list, with a vowel, is still greeted: a known limit", () => {
    // Capitals alone cannot tell "CNOR" from "JOHN"; a wider rule lost real names.
    check(same({ "Smith, CNOR Jane": "CNOR", "SMITH, ACNP JANE": "Acnp", "Smith, AuD John": "AuD" }));
    check([["DR. WEI CEN", "Wei", "Wei"]]);
  });

  it("a surname that opens with a lower-case particle is no first name", () => {
    check(same({ "de la Cruz, RN": null, "de la Cruz": null, "van der Berg, MD, FACS": null }));
    // A record with no capital at all is read as before.
    check(same({ "ben smith": "ben", "al smith": "al" }));
  });

  it("the title is Dr as written, never the initials D.R.", () => {
    check(same({ "D.R. Smith": null, "D-R Smith": null, "Dr/ Smith": null }));
  });

  it("a surname out of capitals is never left as initials", () => {
    check([
      ["DR. WU", null, "Dr. Wu"],
      ["MD WU", null, "Dr. Wu"],
      ["DR. NG", null, "Dr. Ng"],
      ["DR. LI", null, "Dr. Li"],
    ]);
  });

  // The four questions the build left open, as put to the owner (Mike,
  // 2026-12-07): "Dr. Jordan Avery" greets Jordan; only MD and DO first earn
  // "Dr."; "Md Rahman" is a given name; capitals-only "DO NGUYEN" and "MA
  // LIN" greet nobody. Answer: "All 4 are good".
  it("the owner's four answers", () => {
    check(same({ "Dr. Jordan Avery": "Jordan", "PhD Avery": null, "DPM Avery": null, "Md Rahman": "Md", "DO NGUYEN": null, "MA LIN": null }));
  });

  it("a title and a full name is still greeted by first name", () => {
    check(same({ "Dr. Jordan Avery": "Jordan", "Dr Jordan Avery": "Jordan", "Dr. Jordan Avery, MD": "Jordan", "Dr. JORDAN AVERY": "Jordan" }));
  });

  it("a trailing credential means the first name, never Dr.", () => {
    check(same({ "Jordan Avery, MD": "Jordan", "Jordan Avery MD": "Jordan", "Jordan Avery, D.O.": "Jordan", "Avery, Jordan, MD": "Jordan", "JORDAN AVERY MD": "Jordan" }));
  });

  it("a word written as a name is a name: Do, Ma, Md", () => {
    check(same({ "Do Nguyen": "Do", "Ma Lin": "Ma", "Md Rahman": "Md", "Kim, Do Hyun": "Do" }));
  });

  it("any other credential first is not Dr. and greets nobody", () => {
    check(
      same({
        "RN Smith": null,
        "PA-C Hale": null,
        "NP Hale": null,
        "PhD Avery": null,
        "DPM Avery": null,
        "JD Smith": null,
        "Jr. Smith": null,
        "md anderson": null,
        "m.d. Anderson": null,
        // Other titles are not Dr.
        "Mr. Smith": null,
        "Ms Lee": null,
      }),
    );
  });

  it("the surname keeps its capitals and its lower-case particles; anything unsure greets nobody", () => {
    check([
      ["MD McAllister", null, "Dr. McAllister"],
      ["MD O'Brien", null, "Dr. O'Brien"],
      ["MD O’Brien", null, "Dr. O’Brien"],
      ["MD Smith-Jones", null, "Dr. Smith-Jones"],
      ["MD de la Cruz", null, "Dr. de la Cruz"],
      ["MD van der Berg", null, "Dr. van der Berg"],
      ["Dr. de la Cruz", null, "Dr. de la Cruz"],
      // A capitalised particle may be a given name ("Van Morrison"): nobody.
      ["MD Van Dyke", null, null],
      ["MD De La Cruz", null, null],
      ["MD St. John", null, null],
      // A full name after the credential: Dr. Avery, or Jordan? Nobody.
      ["MD Jordan Avery", null, null],
      // Not a surname.
      ["MD anderson", null, null],
      ["MD PhD", null, null],
      ["MD J.", null, null],
      ["MD A", null, null],
      ["MD R2", null, null],
      ["Dr. MD", null, null],
      ["MD", null, null],
      ["Dr.", null, null],
      // Something that is not a credential after the comma.
      ["MD Anderson, Jordan", null, null],
      ["MD Anderson, Omaha", null, null],
      ["MD Anderson,", null, null],
      ["Dr. Do", null, "Dr. Do"],
    ]);
  });

  it("a record all in capitals: the surname in normal case, and DO cannot be told from Do", () => {
    check([
      ["MD ANDERSON", null, "Dr. Anderson"],
      ["M.D. ANDERSON", null, "Dr. Anderson"],
      ["DR. ANDERSON", null, "Dr. Anderson"],
      ["MD O'BRIEN", null, "Dr. O'Brien"],
      ["MD SMITH-JONES", null, "Dr. Smith-Jones"],
      ["MD ANDERSON, FACS", null, "Dr. Anderson"],
      ["D.O. NGUYEN", null, "Dr. Nguyen"],
      ["DO NGUYEN", null, null],
      ["MA LIN", null, null],
      ["DR. DO", null, null],
      // The capital after "Mc" cannot be placed.
      ["MD MCALLISTER", null, null],
      // Particles cannot be told from a given name without their case.
      ["MD DE LA CRUZ", null, null],
    ]);
  });

  it("firstNameOf never answers with Dr.", () => {
    for (const name of ["MD Anderson", "Dr. Anderson", "MD ANDERSON", "D.O. Lee", "Dr. de la Cruz", "MD Anderson, FACS"]) {
      expect(firstNameOf(name), name).toBeNull();
      expect(greetingNameOf(name), name).toMatch(/^Dr\. \p{L}/u);
    }
  });
});

describe("4. a name all in capitals is shown in normal case", () => {
  it("re-cases the given name, with a capital after a hyphen or an apostrophe", () => {
    check(
      same({
        "AVERY, JORDAN": "Jordan",
        "JORDAN AVERY": "Jordan",
        JORDAN: "Jordan",
        "AVERY, MARY-ANN": "Mary-Ann",
        "O'NEIL, D'ARCY": "D'Arcy",
        "O’NEIL, D’ARCY": "D’Arcy",
        "JOSÉ ÁLVAREZ": "José",
        "ÁLVAREZ, ÍÑIGO": "Íñigo",
        "VAN DER BERG, ANNA": "Anna",
        "AVERY JR., JORDAN": "Jordan",
        "DR. JORDAN AVERY": "Jordan",
        // Listed credentials and titles do not make the name mixed-case.
        "JORDAN AVERY, PhD": "Jordan",
        "JORDAN AVERY, MEd": "Jordan",
        "Dr. JORDAN AVERY": "Jordan",
        // Inner capitals are lost: an accepted cost.
        "DESHAWN LEE": "Deshawn",
      }),
    );
  });

  it("a name with any lower-case letter is never re-cased", () => {
    check(
      same({
        "McKenna Smith": "McKenna",
        "DeShawn Lee": "DeShawn",
        "Van Dyke, McKenzie": "McKenzie",
        "Smith, JOHN": "JOHN",
        "JOHN Smith": "JOHN",
        "Smith, TJ": "TJ",
        "dana lee": "dana",
      }),
    );
  });

  it("tells initials from a short name: no vowel stays, two letters are re-cased only from the short list", () => {
    check(
      same({
        "SMITH, TJ": "TJ",
        "SMITH, CJ": "CJ",
        "SMITH, BJR": "BJR",
        // Two letters with a vowel, a known given name.
        "LEE, JO": "Jo",
        "LEE, AL": "Al",
        "LEE, ED": "Ed",
        "LEE, BO": "Bo",
        "LEE, TY": "Ty",
        "JO LEE": "Jo",
        // Two letters with a vowel, not on the list: it cannot tell, so as stored.
        "SMITH, AJ": "AJ",
        "SMITH, EJ": "EJ",
        "AJ SMITH": "AJ",
      }),
    );
  });

  it("a word that opens MC greets nobody: the capital cannot be placed", () => {
    check(same({ "MCKENZIE SMITH": null, "SMITH, MCKENNA": null }));
  });
});

describe("the Scheduler Hub's own 63 name cases (its tests/landing/rules.test.ts on main, 2026-12-07)", () => {
  // [name, the Scheduler's answer, the greeting's name here]. A row whose two
  // answers differ carries the ruling or the choice that decides it.
  const CASES: readonly (readonly [string, string | null, string | null, string?])[] = [
    ["Jordan Avery, MD", "Jordan", "Jordan"],
    ["Robin Hale, PA-C", "Robin", "Robin"],
    ["Jordan Avery, M.D.", "Jordan", "Jordan"],
    ["Jordan Avery, Ph.D", "Jordan", "Jordan"],
    ["Jordan Avery, md", "Jordan", "Jordan"],
    ["Jordan Avery, DO, FAAOS", "Jordan", "Jordan"],
    ["Jordan Avery, Jr.", "Jordan", "Jordan"],
    ["Jordan Avery, III", "Jordan", "Jordan"],
    ["Robin Hale, APRN", "Robin", "Robin"],
    ["Robin Hale, NP", "Robin", "Robin"],
    ["Robin Hale, DPT", "Robin", "Robin"],
    ["Hale, Robin", "Robin", "Robin"],
    ["Hale, Robin, MD", "Robin", "Robin"],
    ["Hale, Robin MD", "Robin", "Robin"],
    ["Avery Jr., Jordan", "Jordan", "Jordan"],
    ["Whitfield, Dana M", "Dana", "Dana"],
    ["Hale, Mary-Ann", "Mary-Ann", "Mary-Ann"],
    ["Hale, Jo", "Jo", "Jo"],
    ["Hale, Dr. Robin", "Robin", "Robin"],
    ["Dr. Jordan Avery", "Jordan", "Jordan"],
    ["Dr Jordan Avery", "Jordan", "Jordan"],
    ["dr. Jordan Avery", "Jordan", "Jordan"],
    ["Dr. Jordan Avery, MD", "Jordan", "Jordan"],
    ["Drew Avery", "Drew", "Drew"],
    ["MD, PhD", null, null],
    ["AVERY, JORDAN", null, "Jordan", "ruling 4"],
    ["Jordan Avery,", null, null],
    [", MD", null, null],
    ["Dr. Avery", null, "Dr. Avery", "choice under ruling 3: the title Dr. and a surname"],
    ["Dr.", null, null],
    ["Avery, 123", null, null],
    ["Jordan, MD", null, null],
    ["Smith, TJ", null, "TJ", "ruling 1"],
    ["Smith, AJ", null, "AJ", "ruling 1"],
    ["Smith, T.J.", null, null],
    ["Smith, T", null, null],
    ["Smith, PA-C", null, null],
    ["Dr. Avery, MD", null, "Dr. Avery", "choice under ruling 3: the title Dr. and a surname, credentials after"],
    ["Avery Jr., TJ", null, "TJ", "ruling 1"],
    ["Avery Jr., J.", null, null],
    ["Jordan Avery, M.Ed.", "Jordan", "Jordan"],
    ["Jordan Avery, Pharm.D.", "Jordan", "Jordan"],
    ["Jordan Avery, PharmD", "Jordan", "Jordan"],
    ["Jordan Avery, OTR/L", "Jordan", "Jordan"],
    ["Jordan Avery, Esq.", "Jordan", "Jordan"],
    ["Jordan Avery, Esq", "Jordan", "Jordan"],
    ["Jordan Avery, MD", "Jordan", "Jordan"],
    ["Jordan Avery, PA-C", "Jordan", "Jordan"],
    ["Jordan Avery, DO, FAAOS", "Jordan", "Jordan"],
    ["Jordan Avery, 3rd", "Jordan", "Jordan"],
    ["Doe, Jane", "Jane", "Jane"],
    ["Doe, Jane, MD", "Jane", "Jane"],
    ["Avery Jr., Jordan", "Jordan", "Jordan"],
    ["Hale, Jo", "Jo", "Jo"],
    ["O'Neil, Mary-Ann", "Mary-Ann", "Mary-Ann"],
    ["O’Neil, D’Arcy", "D’Arcy", "D’Arcy"],
    ["JORDAN AVERY", null, "Jordan", "ruling 4"],
    ["MD Anderson", null, "Dr. Anderson", "ruling 3 as the owner changed it"],
    ["J. Avery", null, null],
    ["Jane.", null, null],
    ["TJ", null, "TJ", "choice under ruling 1: initials alone are greeted as initials after a surname are"],
    ["R2 Avery", null, null],
    ["Jordan/Robin Avery", null, null],
  ];

  it("there are 63, and each gives the answer stated", () => {
    expect(CASES).toHaveLength(63);
    for (const [name, , here] of CASES) expect(greetingNameOf(name), name).toBe(here);
  });

  it("nine differ from the Scheduler's answer, each by a ruling or a named choice", () => {
    const differing = CASES.filter(([, scheduler, here]) => scheduler !== here);
    expect(differing.map(([name]) => name)).toEqual(["AVERY, JORDAN", "Dr. Avery", "Smith, TJ", "Smith, AJ", "Dr. Avery, MD", "Avery Jr., TJ", "JORDAN AVERY", "MD Anderson", "TJ"]);
    for (const [name, , , why] of differing) expect(why, name).toBeTruthy();
    // No row the Scheduler greets is greeted differently or lost here.
    for (const [name, scheduler, here] of CASES) if (scheduler !== null) expect(here, name).toBe(scheduler);
  });

  it("firstNameOf agrees with the greeting's name wherever that is not Dr.", () => {
    for (const [name, , here] of CASES) expect(firstNameOf(name), name).toBe(here?.startsWith("Dr. ") ? null : here);
  });
});

describe("the shape of an answer", () => {
  it("is exported from the ui barrel beside firstNameOf", () => {
    expect(greetingFromUi).toBe(greetingNameOf);
    expect(fromUi).toBe(firstNameOf);
  });

  it("is null for anything that is not a usable name", () => {
    for (const v of ["", "   ", "dana.lee@example.org", "MD <md@example.org>", "12345", ",", ", MD", "MD", "Lee,", null, undefined, 7, {}]) {
      expect(greetingNameOf(v), String(v)).toBeNull();
    }
    expect(greetingNameOf(`MD ${"A".repeat(41)}`)).toBeNull();
  });
});

// v0.46.4. After a comma the rule passed over a leading title and took the
// one word left for a first name without asking whether it was a credential:
// "Avery, Dr. MD" greeted "MD", "Avery, Dr. RN" "RN", "Avery, Mr. Jr" "Jr"
// (found by the Scheduler Hub's property test on v0.46.1; that hub answered
// for the shape itself in `lib/landing/rules.ts`). Owner (Mike, 2026-12-08),
// asked "The hub now handles one odd name shape itself (a title, then one
// credential, after the comma). The lasting fix belongs in the shared package
// every hub uses. Make it there too?": "Yes, fix it in the shared package".
// What the shape is greeted with is his ruling for that hub the same day
// ("Good morning Dr. Surname preferred", then "1-yes,2-no,3-yes,4-yes":
// everything before the comma is the surname; the first of several titles is
// used; the record's own title whatever the credential; a generational suffix
// is dropped). Every row is the Scheduler Hub's own, with its answer; the
// third column is what v0.46.3 answered. The word rules are engineering choices.
describe("a title, then one credential, after the comma (v0.46.4)", () => {
  it("is greeted by the record's first title and its surname, never by the credential", () => {
    const rows: readonly (readonly [name: string, greeting: string, before: string | null])[] = [
      ["Avery, Dr. MD", "Dr. Avery", "MD"],
      ["AVERY, DR. MD", "Dr. Avery", "MD"],
      ["Avery, Dr. md", "Dr. Avery", "md"],
      ["Avery, Dr. RN", "Dr. Avery", "RN"],
      ["Avery, Dr. PA-C", "Dr. Avery", null],
      ["Avery, Mr. Jr", "Mr. Avery", "Jr"],
      ["Avery, Dr. III", "Dr. Avery", "III"],
      ["AVERY, DR. DO", "Dr. Avery", "Do"],
      ["Van Dyke, Dr. MD", "Dr. Van Dyke", null],
      ["de la Cruz, Dr. MD", "Dr. de la Cruz", null],
      ["Jordan Avery, Dr. MD", "Dr. Jordan Avery", null],
      ["VAN DYKE, DR. MD", "Dr. Van Dyke", null],
      ["O'Neil-Smith, Dr. MD", "Dr. O'Neil-Smith", "MD"],
      ["St. James, Dr. MD", "Dr. St. James", null],
      ["Avery, Prof. Dr. PhD", "Prof. Avery", "PhD"],
      ["Avery, Dr. MD, FACS", "Dr. Avery", "MD"],
    ];
    for (const [name, greeting] of rows) {
      expect(greetingNameOf(name), name).toBe(greeting);
      expect(firstNameOf(name), name).toBeNull(); // "Dr. Avery" is not a first name
    }
  });

  it("shows each title in one spelling and the surname as a name", () => {
    const rows: Record<string, string> = {
      "Avery, dr MD": "Dr. Avery",
      "Avery, DR MD": "Dr. Avery",
      "Avery, Mr MD": "Mr. Avery",
      "Avery, MRS. RN": "Mrs. Avery",
      "Avery, ms RN": "Ms. Avery",
      "Avery, Ms. RN": "Ms. Avery",
      "Avery, MS. RN": "Ms. Avery",
      "Avery, miss RN": "Miss Avery",
      "Avery, SISTER RN": "Sister Avery",
      "Avery, prof PhD": "Prof. Avery",
      "Avery Jr., Dr. MD": "Dr. Avery",
      "O'NEIL, DR. MD": "Dr. O'Neil",
      "MARY-ANN, DR. MD": "Dr. Mary-Ann",
      "Álvarez, Dr. MD": "Dr. Álvarez",
      "McKenzie, Dr. MD": "Dr. McKenzie",
      "Do, Dr. MD": "Dr. Do",
      "DE LA CRUZ, DR. MD": "Dr. De La Cruz",
      "O'NEIL-SMITH, DR. MD": "Dr. O'Neil-Smith",
      "ST. JAMES, DR. MD": "Dr. St. James",
      "St James, Dr. MD": "Dr. St James",
      "van der Berg, Dr. MD": "Dr. van der Berg",
      "Van Dyke Jr., Dr. MD": "Dr. Van Dyke",
      "van der Berg III, Mr. Jr": "Mr. van der Berg",
      "Ana de la Cruz, Dr. MD": "Dr. Ana de la Cruz",
      "Van, Dr. MD": "Dr. Van",
      "Do Nguyen, Dr. MD": "Dr. Do Nguyen",
    };
    for (const [name, greeting] of Object.entries(rows)) {
      expect(greetingNameOf(name), name).toBe(greeting);
      expect(firstNameOf(name), name).toBeNull();
    }
  });

  it("greets nobody when the surname cannot be read with confidence", () => {
    const names = [
      ", Dr. MD",
      " , Dr. MD",
      "MD , Dr. MD",
      "MD, Dr. MD",
      "md, Dr. MD",
      "DO, DR. MD",
      "Jr, Dr. MD",
      "Dr., Dr. MD",
      "Dr. Avery, Dr. MD",
      "Ana Maria de la Cruz, Dr. MD",
      "Jordan MD, Dr. MD",
      "MD Avery, Dr. MD",
      "Avery md, Dr. MD",
      "Dr Avery, Dr. MD",
      "Jordan Miss Avery, Dr. MD",
      "Jr Avery, Dr. MD",
      "Avery Jr Smith, Dr. MD",
      "de la, Dr. MD",
      "Cruz de la, Dr. MD",
      "St., Dr. MD",
      "James St., Dr. MD",
      "J Avery, Dr. MD",
      "J. Avery, Dr. MD",
      "Van DYKE, Dr. MD",
      "de la CRUZ, Dr. MD",
      "VAN MCKENZIE, DR. MD",
      "Van Dyke x1, Dr. MD",
      `${"Abcdefghij ".repeat(3)}Abcdefgh, Dr. MD`,
      "A, Dr. MD",
      "x1, Dr. MD",
      "Avery-, Dr. MD",
      "dana@example.test, Dr. MD",
      `${"x".repeat(41)}, Dr. MD`,
      "MCKENZIE, DR. MD",
      "Avery, Dr. MD, Omaha",
      "Avery, Dr. MD,",
    ];
    for (const name of names) {
      expect(greetingNameOf(name), name).toBeNull();
      expect(firstNameOf(name), name).toBeNull();
    }
  });

  it("takes nothing else: every near miss is answered as before", () => {
    check([
      ...same({
        // A given name after the title, also one spelt like a credential.
        "Hale, Dr. Robin": "Robin",
        "Smith, Dr. TJ": "TJ",
        "Kim, Dr. Do": "Do",
        "Rahman, Dr. Md": "Md",
        "Hale, Dr. Robin MD": "Robin",
        // No title after the comma.
        "Jordan Avery, MD": "Jordan",
        "Dr. Jordan Avery, MD": "Jordan",
        "Avery, MD": null,
        "Smith, MD John": null,
        // Several words after the title.
        "Avery, Dr. MD PhD": null,
        "Avery, Dr. Robin Lee": "Robin",
        // A title alone after the comma.
        "Avery, Dr.": null,
      }),
      ["MD Anderson", null, "Dr. Anderson"],
      ["Dr. Avery, MD", null, "Dr. Avery"],
      ["Dr. Lee", null, "Dr. Lee"],
    ]);
  });

  it("MS in capitals with no dot is the degree, not the title: the record is read as before", () => {
    // "Jordan Avery, MS RN" is a nurse with a master's degree, never "Ms. Jordan Avery".
    check(
      same({
        "Jordan Avery, MS RN": "Jordan",
        "Jordan Avery, MS PA-C": "Jordan",
        "JORDAN AVERY, MS RN": "Jordan",
        "Avery, MS RN": null,
        "AVERY, MS RN": null,
      }),
    );
    check([["MD Anderson, MS RN", null, "Dr. Anderson"]]);
    // Beside another title the degree is passed over, and is never the greeting (v0.46.3 greeted "MD" for both).
    check([
      ["Avery, Dr. MS MD", null, "Dr. Avery"],
      ["Avery, MS Dr. MD", null, "Dr. Avery"],
      ["Avery, Dr. MS", null, "Dr. Avery"],
    ]);
  });

  it("firstNameOf never answers with a title", () => {
    for (const name of ["Avery, Dr. MD", "Avery, Mr. Jr", "Avery, Prof. Dr. PhD", "Van Dyke, Dr. MD"]) expect(firstNameOf(name), name).toBeNull();
  });
});
