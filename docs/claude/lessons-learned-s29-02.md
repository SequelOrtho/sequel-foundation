# Lessons learned (Dec 2026, the first press on a dialog: v0.54.1) (lessons-learned-s29-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, the first press on a dialog: v0.54.1)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **A callback copied into a ref by a passive effect is one render old for a moment, and a press can land in it.** `Dialog` kept the caller's `onClose` in a ref and updated it in a `useEffect`. In the Project Hub, when "Creating…" cleared, the first press of ✕ still ran the busy render's `onClose`, which refuses, so nothing happened; the second press closed the box. Nothing was lost. The other way round, a press just as busy began ran the `onClose` that closes.
