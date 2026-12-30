/** The size a hub's CLAUDE.md must stay under, in bytes (150,000). */
export declare const CLAUDE_MD_LIMIT_BYTES: number;
/** Where the long entries live, relative to the repository root. */
export declare const CLAUDE_NOTES_DIR: string;
/** The heading of the section that explains the layout. */
export declare const CLAUDE_INDEX_HEADING: string;
/** Sections `splitClaudeMd` never moves an entry out of, by the first words of their heading. */
export declare const DEFAULT_KEPT_SECTIONS: readonly string[];
/** The file's section headings ("## " lines outside code fences), without the marks. */
export declare function claudeSectionHeadings(claudeMd: string): string[];

export interface ClaudeIndexLine {
    /** The line up to the arrow. */
    stem: string;
    /** The file it names, without ".md". */
    name: string;
}
/** Every line of a CLAUDE.md, outside a code fence, that ends in an arrow and a back-quoted file name (lower-case letters, digits, hyphens). */
export declare function claudeIndexLines(claudeMd: string): ClaudeIndexLine[];
/** Text with its markdown marks taken off and its spacing collapsed. */
export declare function plainText(s: string): string;

export interface ClaudeMdCheckOptions {
    limitBytes?: number;
    notesDir?: string;
}
/**
 * What is wrong with the CLAUDE.md of the checkout at `root`, one sentence
 * each; empty when nothing is. Checks the size, that every index line names
 * an existing file, that every notes file is named, that every index line is
 * the start of exactly one entry in the file it names, and that every entry
 * has one index line and no second (an entry starts at a bullet, or at an unindented line
 * after a blank line). A repository with no notes folder and no layout section
 * is held to the size only. Not seen: an entry cut short after its first words.
 */
export declare function claudeMdIssues(root: string, options?: ClaudeMdCheckOptions): string[];

export interface SplitClaudeMdOptions {
    /** An entry longer than this moves (default 1,500 bytes). */
    entryBytes?: number;
    /** A section smaller than this stays whole (default 15,000 bytes). */
    sectionBytes?: number;
    /** A notes file is closed once it would pass this (default 100,000 bytes). */
    partBytes?: number;
    /** The first length tried for an index line's words (default 180). */
    titleChars?: number;
    /** Sections that never move, by the start of their heading. */
    exempt?: readonly string[];
    notesDir?: string;
    /** Notes files already there: name (no ".md") → content. */
    existing?: Readonly<Record<string, string>>;
}
export interface SplitClaudeMdResult {
    claudeMd: string;
    /** New files: name (no ".md") → content. */
    files: Record<string, string>;
    entries: { name: string; indexLine: string; text: string }[];
    moved: number;
    /** True when the layout section was added (first split of a file). */
    addedIndexSection: boolean;
    /**
     * Lines that stay in CLAUDE.md while entries that stood under them moved:
     * a sub-heading ("### …"), or a paragraph ending in a colon directly above
     * a run of bullets. What such a line says of its entries ("not rulings:")
     * is no longer beside them, so the author says it in the notes file.
     */
    leftBehind: { line: string; kind: "heading" | "lead-in"; names: string[]; entries: number }[];
}
/**
 * Move every long entry out, word for word. Throws when the original cannot
 * be rebuilt, byte for byte, by putting each entry back in place of its
 * index line. Writes nothing. An index line is the entry's first words as
 * plain text: back-quotes, asterisks and underscores are dropped, except an
 * underscore with a letter or digit on both sides (`MAX_RETRIES`).
 */
export declare function splitClaudeMd(src: string, options?: SplitClaudeMdOptions): SplitClaudeMdResult;
