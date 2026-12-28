# Lessons learned (Dec 2026, landing band and cards — v0.45.0) (lessons-learned-s12-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, landing band and cards — v0.45.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Run the source hub's test table against the lift before promising a swap with no change.** The clock, date and week rules pass the Scheduler's own cases unchanged. The greeting does not: it uses the foundation's `firstNameOf`, which answers differently from the Scheduler's local copy on 8 of that hub's 63 name cases ("Smith, TJ" greets TJ here and nobody there; "Jordan Avery, M.Ed." greets nobody here and Jordan there). Say so in the hand-off; do not paper over it in the new code.
