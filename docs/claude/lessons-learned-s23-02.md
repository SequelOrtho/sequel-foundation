# Lessons learned (Dec 2026, one set of date helpers and a clock guard: v0.53.0) (lessons-learned-s23-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, one set of date helpers and a clock guard: v0.53.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Naming a zone made "midnight" a question.** Incident's `centralDayStart` tried the two Central offsets, which is right for one zone. With any zone allowed, midnight does not exist on some days (Santiago's clocks go from 23:59:59 to 01:00), so `dayStart` verifies its answer (that moment reads the wanted day and the millisecond before does not) and otherwise searches for the first moment the day reads. Central's answers are byte for byte Incident's (its own cases are ported).
