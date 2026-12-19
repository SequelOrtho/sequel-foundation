import type { SourceFile } from "./scrollers.mjs";

/** The shortest reason an exception may give. */
export declare const CLOCK_REASON_MIN_LENGTH: number;

export interface ClockRule {
    /** What a report calls this way of reading a date. */
    name: string;
    pattern: RegExp;
    /**
     * Given the text of the call the match opens (from its "(" through the
     * matching ")"), true when the match is fine after all (a format that
     * names a `timeZone`).
     */
    unlessCall?: (call: string) => boolean;
}

/**
 * The ways of reading a date the check knows to be wrong: a Date's local or
 * UTC parts, a cut of `toISOString()`, a cut of an ISO date string, a locale
 * format with no `timeZone`, a Date built from parts in the machine's zone,
 * a date-time parsed in the machine's zone.
 */
export declare const CLOCK_RULES: readonly ClockRule[];

export interface ClockRead {
    /** 1-based line of the read. */
    line: number;
    /** The line, trimmed. */
    text: string;
    /** The rule's name. */
    rule: string;
}
export interface ClockReadHit extends ClockRead {
    path: string;
}

/**
 * A reviewed exception. With a `snippet`, the flagged lines of `path` that
 * contain it; without one, the whole file (the hub's own date helper
 * module). A reason is required so an exception is a decision someone wrote
 * down.
 */
export interface ClockAllowance {
    path: string;
    snippet?: string;
    reason: string;
}

export interface ClockGuardOptions {
    allow?: readonly ClockAllowance[];
    /** A hub's own extra patterns (`toIsoDate(new Date())`), reported under their names. */
    extraRules?: readonly ClockRule[];
}

/** Every wrong read in one file's source, in line order; comment lines are skipped. */
export declare function findClockReadsInSource(source: string, options?: Pick<ClockGuardOptions, "extraRules">): ClockRead[];

/**
 * Every date in `files` read off the machine's clock, in UTC or with no zone
 * named, that no `allow` entry covers (DESIGN-CONVENTIONS §4 "Two kinds of
 * date"). In a hub's vitest suite:
 *
 *   const files = collectSourceFiles(process.cwd(), ["app", "components", "lib", "netlify"]);
 *   const hits = findClockReads(files, { allow: ALLOW });
 *   expect(hits, formatClockReads(hits)).toEqual([]);
 *   const stale = findStaleClockAllowances(files, ALLOW);
 *   expect(stale, formatStaleClockAllowances(stale)).toEqual([]);
 */
export declare function findClockReads(files: readonly SourceFile[], options?: ClockGuardOptions): ClockReadHit[];

export interface StaleClockAllowance extends ClockAllowance {
    /** `stale`: covers no flagged line (or, with no snippet, no scanned file). `no-reason`: the reason is missing or too short. */
    problem: "stale" | "no-reason";
}

/** The `allow` entries that cover nothing any more, or give no reason. */
export declare function findStaleClockAllowances(files: readonly SourceFile[], allow: readonly ClockAllowance[], options?: Pick<ClockGuardOptions, "extraRules">): StaleClockAllowance[];

/** A readable report: one entry per hit, with the two ways out. */
export declare function formatClockReads(hits: readonly ClockReadHit[]): string;
/** A readable report of `findStaleClockAllowances`. */
export declare function formatStaleClockAllowances(stale: readonly StaleClockAllowance[]): string;

/**
 * The source files under `dirs` (relative to `root`): the model-lock
 * collector, minus anything under a `generated` folder.
 */
export declare function collectSourceFiles(root: string, dirs: readonly string[], extensions?: readonly string[]): SourceFile[];
