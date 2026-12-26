# Lessons learned (Sep 2026, v0.11.1 label pass + release automation) (lessons-learned-s4)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Sep 2026, v0.11.1 label pass + release automation)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Match sibling label typography, don't restyle the control.** `labelClassName` exists so a converted dropdown's label matches its neighbours (`Field` = `text-sm text-zinc-600 dark:text-zinc-400`; Project Hub `labelCls`; Audit Hub navy labels); pass only typography utilities, never the wrapper's own stack (block wrapper, inline label, `mt-0.5` control — see "Two primitives, one geometry" below). Sites whose neighbours already use the foundation default, and every `hideLabel` site, need nothing.
