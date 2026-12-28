# Lessons learned (Sep 2026, `INPUT_CLASS` rollout — v0.16.0 / v0.16.1) (lessons-learned-s6-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Sep 2026, `INPUT_CLASS` rollout — v0.16.0 / v0.16.1)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **Seeded local Postgres makes hub screenshots possible.** The Project Hub 500s without a DB; `prisma db push` + seed into a throwaway cluster, `next start`, then headless Chromium (`--force-dark-mode` resolves the "Browser" theme to `data-theme="dark"`) gave real light/dark form screenshots. Stop the server and cluster afterwards — agent-started `next-server`s outlive the agent, and the session's permission guard may refuse to kill them later.
