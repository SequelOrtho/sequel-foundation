# Lessons learned (Dec 2026, tables without sideways scroll — v0.51.0) (lessons-learned-s21-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, tables without sideways scroll — v0.51.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Two patterns, both CSS over one DOM, both keyed to the box's width.** A record table stacks under its box's stack width (`TableBox`, `StackCell`, `data-stack`); a true grid windows its column axis (`ColumnWindowBox`, `useColumnWindow`, `ColumnWindowControls`). The only script is the window's start index. One DOM is what lets a server component, a stored-node renderer and a file opened from disk use them, and what keeps a detail row's state through a rotate.

- **A container query measures the content box, which is how a grid says how much room its held columns take.** The window's box has `padding-inline-end: var(--col-held)`, so the bands count only the windowed share. Pulling the children back over the padding with a negative margin did nothing for a `w-full` table (its width was already resolved against the content box: 544 of 720px); the children take `width: calc(100% + var(--col-held))` instead.
