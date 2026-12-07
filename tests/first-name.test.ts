import { describe, expect, it } from "vitest";
import { firstNameOf } from "../ui/first-name";

const each = (cases: Record<string, string | null>) => {
  for (const [input, want] of Object.entries(cases)) expect(firstNameOf(input), input).toBe(want);
};

describe("firstNameOf", () => {
  it("takes the first word of a plain name", () => {
    each({
      "Dana Lee": "Dana",
      "  Dana   Lee ": "Dana",
      Dana: "Dana",
      "José Álvarez": "José",
      "Mary-Kate O'Neil": "Mary-Kate",
      "Mary Ann Smith": "Mary",
      // A given name that is also a credential, written first.
      "Do Nguyen": "Do",
      "Ma Lin": "Ma",
      "John Smith MD": "John",
    });
  });

  it("never takes a credential for a first name", () => {
    each({
      "John Smith, MD": "John",
      "John Smith, M.D.": "John",
      "John Smith, DO": "John",
      "John Smith, MD, FACS": "John",
      "Dana Lee, PA-C": "Dana",
      "Dana Lee, PT, DPT": "Dana",
      "Dana Lee, PA-C ATC": "Dana",
      "John Smith, Jr.": "John",
      "John Smith, III": "John",
      // Shown in normal case since v0.46.0 (owner ruling 4, 2026-12-07); was "JOHN".
      "JOHN SMITH, MD": "John",
      // Credentials the list does not hold, by their shape.
      "Dana Lee, ONC": "Dana",
      "Dana Lee, CCRN": "Dana",
      "Dana Lee, DrPH": "Dana",
      "Dana Lee, AuD": "Dana",
      "Dana Lee, MEd": "Dana",
      "Dana Lee, MSN-Ed": "Dana",
      "Dana Lee, PGY-2": "Dana",
      "Dana Lee, MS4": "Dana",
      "Dana Lee, NP-C": "Dana",
      "Dana Lee, RN-BC": "Dana",
      "Dana Lee, MD-PhD": "Dana",
      "Dana Lee, DScPT": "Dana",
      "Dana Lee, PA-C (Hand)": "Dana",
      "Dana Lee, CMA (AAMA)": "Dana",
      "Dana Lee, RD, LD": "Dana",
      "Dana Lee, OT/L": "Dana",
    });
  });

  it("reads a directory name written Last, First", () => {
    each({
      "Smith, John": "John",
      "Smith, John A.": "John",
      // Normal case since v0.46.0 (owner ruling 4); was "JOHN".
      "SMITH, JOHN": "John",
      "Smith, John, MD": "John",
      "Smith Jr., John": "John",
      "O'Brien, Pat": "Pat",
      "Van Der Berg, Anna": "Anna",
      "de la Cruz, María": "María",
      "Lee, Al": "Al",
      "Lee, DJ": "DJ",
      "Kim, Do Hyun": "Do",
      "Van Dyke, DeShawn": "DeShawn",
      "Van Dyke, McKenzie": "McKenzie",
    });
  });

  it("is null, never a surname or a credential, when the name is doubtful", () => {
    each({
      // One word, then only credentials: a person called Do, or a credential?
      "Nguyen, Do": null,
      "Smith, MD": null,
      "Lee, RN": null,
      "Smith, JD": null,
      "Wong, Ms": null,
      // Several words, then two capitals: initials, or an unlisted credential?
      "Van Dyke, CJ": null,
      "De La Cruz, TJ": null,
      "McDonald Smith, DJ": null,
      // All capitals, several words, an unlisted word after.
      "DANA LEE, ONC": null,
      // Normal case since v0.46.0 (owner ruling 4); was "ANNA".
      "VAN DER BERG, ANNA": "Anna",
      // Several words, then a word that is no credential: a place, a role, or a person?
      "Dana Lee, Omaha": null,
      "Dana Lee, Ortho": null,
      "Dana Lee, Director": null,
      "Dana Lee, Fox Valley": null,
      "Garcia Lopez, Maria": null,
      "Garcia Lopez, Mary-Kate": null,
      "Dana Lee, VP": null,
      // An initial, a digit, punctuation.
      "Smith, J.": null,
      "J. Smith": null,
      '"Dana Lee"': null,
      "(Dana) Lee": null,
      "Lee, Dana;MD": null,
      "dana.lee": null,
      "Smith, John, Nebraska Clinic": null,
    });
  });

  it("skips a leading title, and never greets with a surname after one", () => {
    each({
      "Dr. Dana Lee": "Dana",
      "Rev. Dana Lee": "Dana",
      "Sister Mary Smith": "Mary",
      "Dr Dana Lee, MD": "Dana",
      "Lee, Dr. Dana": "Dana",
      "Ms. Ma Lin": "Ma",
      "Dr. Lee": null,
      "Ms Lee": null,
      "Dr.": null,
    });
  });

  it("is null when there is no usable name, so the caller greets without one", () => {
    for (const v of ["", "   ", "dana.lee@example.org", "Dana <dana@example.org>", "12345", ",", ", MD", "MD", "Lee,", null, undefined, 7, {}]) {
      expect(firstNameOf(v), String(v)).toBeNull();
    }
    expect(firstNameOf("A".repeat(41))).toBeNull();
  });
});
