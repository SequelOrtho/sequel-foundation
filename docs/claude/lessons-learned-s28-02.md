# Lessons learned (Dec 2026, a Sign Out that holds: v0.54.0) (lessons-learned-s28-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, a Sign Out that holds: v0.54.0)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **The same cookie order had a second victim.** On Netlify the proxy's cookie lands after the route's on the sign-in callback too, so a person signing in over the last person's leftover cookie would become that person; with the new check it would have been the proxy's *deletion* of the dead cookie undoing the new sign-in. The bypass now covers `/api/auth/callback/*` and `/api/auth/signout`. When a fix names one path, list every path whose answer writes the same cookie.
