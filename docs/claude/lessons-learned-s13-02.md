# Lessons learned (Dec 2026, greeting names — v0.46.0) (lessons-learned-s13-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, greeting names — v0.46.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Four independent reads, four defects: stop widening.** The v0.46.1 fix was too narrow, then took "MARY-JO" for a credential, then "Smith, JOHN Lee", then (with 19 list entries added) greeted "DR. WEI CEN" as "Dr. Wei". Each fix was reasonable and each reached further than its tests. What shipped is the part every read agreed on, with the rest written down as known limits. A name rule is compared old against new over a large generated set before it is proposed, not after.
