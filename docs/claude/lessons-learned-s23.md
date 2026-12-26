# Lessons learned (Dec 2026, the landing page on the hubs) (lessons-learned-s23)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, the landing page on the hubs)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **A server-rendered home can drop a side effect of the fetch it replaces.** The Market Expansion Hub's old home fetched `/api/pipeline` from the browser, and that route also erased Undo copies past their window. The new home read its counts on the server and no longer called the route, so the clean-up stopped for people who only visit Home; the independent review caught it. When a page stops calling a route, read the whole handler for what else it does, and keep it (one shared function, called from both) or say it was dropped.
