# Lessons learned (Dec 2026, six small follow-ups: v0.58.7) (lessons-learned-s39-02)

Part of this repository's CLAUDE.md, kept here word for word so that CLAUDE.md stays small enough to load. It binds exactly as CLAUDE.md does. CLAUDE.md's section "Lessons learned (Dec 2026, six small follow-ups: v0.58.7)" has one index line per entry below, in the same order. Links and paths in it are written from the repository root, as they were in CLAUDE.md.

- **A message about a button belongs where the button is.** A seventh fix, words for an Undo whose request got no answer, was built as a toast and taken out before release: in four review rounds each change to its words or its time opened a case where the toast and the strip disagreed (it sent people to a reload that discards the Undo; it outlived its button; it pointed at a later delete's). Built in v0.59.0 with the state shown in the strip, tied to its ticket (entry below).
