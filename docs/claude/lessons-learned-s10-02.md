# Lessons learned (Nov 2026, frozen table headers — v0.40.0) (lessons-learned-s10-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Nov 2026, frozen table headers — v0.40.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **A bar fixed to the top of the window has to be marked, and no hub is yet.** Headers freeze under a bar that carries `data-frozen-inset` and behind one that does not. Project Hub's project-page bar (`app/projects/[id]/StickyProjectHeader.tsx`, `fixed inset-x-0 top-0 z-40`) is the one such bar in the fleet today and does not carry the attribute: adding it is a named step of the Project Hub's pin-bump PR, with the mount and the removal of its local copy.
