import { describe, expect, it } from "vitest";
import { firstNameOf } from "../ui/first-name";

describe("firstNameOf", () => {
  it("takes the first word of a plain name", () => {
    expect(firstNameOf("Dana Lee")).toBe("Dana");
    expect(firstNameOf("  Dana   Lee ")).toBe("Dana");
    expect(firstNameOf("Dana")).toBe("Dana");
    expect(firstNameOf("José Álvarez")).toBe("José");
    expect(firstNameOf("Mary-Kate O'Neil")).toBe("Mary-Kate");
  });

  it("never takes a credential for a first name", () => {
    expect(firstNameOf("John Smith, MD")).toBe("John");
    expect(firstNameOf("John Smith, M.D.")).toBe("John");
    expect(firstNameOf("John Smith, MD, FACS")).toBe("John");
    expect(firstNameOf("Dana Lee, PA-C")).toBe("Dana");
    expect(firstNameOf("Dana Lee, PT, DPT")).toBe("Dana");
    expect(firstNameOf("Dana Lee, PA-C ATC")).toBe("Dana");
    expect(firstNameOf("John Smith, Jr.")).toBe("John");
    expect(firstNameOf("John Smith, III")).toBe("John");
    // A credential the list does not hold, after a mixed-case full name.
    expect(firstNameOf("Dana Lee, ONC")).toBe("Dana");
  });

  it("reads a directory name written Last, First", () => {
    expect(firstNameOf("Smith, John")).toBe("John");
    expect(firstNameOf("Smith, John A.")).toBe("John");
    expect(firstNameOf("SMITH, JOHN")).toBe("JOHN");
    expect(firstNameOf("Smith, John, MD")).toBe("John");
    expect(firstNameOf("Van Der Berg, Anna")).toBe("Anna");
    // A short given name in capitals is still a name when the surname is alone.
    expect(firstNameOf("Lee, AL")).toBe("AL");
  });

  it("skips a leading title", () => {
    expect(firstNameOf("Dr. Dana Lee")).toBe("Dana");
    expect(firstNameOf("Dr Dana Lee, MD")).toBe("Dana");
    expect(firstNameOf("Lee, Dr. Dana")).toBe("Dana");
    expect(firstNameOf("Dr.")).toBeNull();
  });

  it("is null when there is no usable name, so the caller greets without one", () => {
    for (const v of ["", "   ", "dana.lee@example.org", "Dana <dana@example.org>", "12345", ",", ", MD", "MD", null, undefined, 7, {}]) {
      expect(firstNameOf(v), String(v)).toBeNull();
    }
    expect(firstNameOf("A".repeat(41))).toBeNull();
  });
});
