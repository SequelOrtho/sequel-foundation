# Lessons learned (Sep 2026, searchable-dropdown rollout — v0.11.0) (lessons-learned-s3)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Sep 2026, searchable-dropdown rollout — v0.11.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Encode a size rule as an adaptive control, not a per-site judgment.** "More than 12 items → searchable" shipped as `AdaptiveSelect` (counts options at render time) so every data-driven select in the fleet adopts it once and self-corrects as tenants grow; only hard-coded enums stay native. The fleet audit found 111 files with `<select>`; ~50 sites converted, ~130 left native — classify by *option source* (data vs. literal enum), not by today's count.
