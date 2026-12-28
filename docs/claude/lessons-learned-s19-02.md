# Lessons learned (Dec 2026, the chosen card in a table cell: v0.49.3) (lessons-learned-s19-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, the chosen card in a table cell: v0.49.3)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Why no test caught any of it: the seeded lists never passed 12 names.** The hubs' fixtures and browser seeds stayed under the searchable threshold, so the searchable card was never drawn in a table cell and the id was only ever read off a native select. The Project Hub's browser suite even has a searchable branch for `#pm-off-picker-<id>` that could not have run (the id matched nothing). When a control switches rendering at a size, seed one list past the size.
