# Lessons learned (Dec 2026, names in an index line: v0.53.6) (lessons-learned-s27-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, names in an index line: v0.53.6)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Known limits, left alone.** A code span's back-quotes are still dropped. An underscore that starts or ends a name is still dropped ("_shared.tsx" reads "shared.tsx"), and so is one beside a backslash or beside a combining accent (a letter written as two characters). As before this release, an entry that opens with a closing bracket, a mark and an opening parenthesis in a row is refused by the split, because the line reads as a link once the mark is gone.
