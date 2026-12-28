# Lessons learned (Nov 2026, the dirty baseline — v0.39.3) (lessons-learned-s9-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Nov 2026, the dirty baseline — v0.39.3)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **The DOM cannot say whether a form came from server HTML, and one case needs to know.** A select with no option marked `selected` starts on the browser's first option when it came from the server, and on its state's value when React drew it in the browser with `value=`. The hook asks React (`useSyncExternalStore`'s server snapshot is used only while hydrating) and passes `hydrating` to `serverSnapshot`; a caller outside the hook passes it too when it knows.
