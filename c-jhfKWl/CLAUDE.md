# CLAUDE.md

## Where the rulings are (read this first)

This file is the part every session loads. Its long entries live under `docs/claude/`, moved word for word, because a session cannot load a very large CLAUDE.md beside its work. One index line stays here in each entry's place, in the same order: the entry's first words, cut short, ending `→ `name``, which means the file `docs/claude/name.md`. *The layout is an engineering choice, not an owner ruling.*

- **Those files bind exactly as this one does.** "A ruling in this file", here, in the skills and in a review, includes them. An index line is a pointer, never the rule. A code comment, test or document that cites "CLAUDE.md" for a rule means this file and those files together.
- **Before you plan, build or review a change, read the entries it touches, whole.** Scan the index lines in the sections below, and search for the screen, route, file, model, role or message you are changing: `grep -rn -i -o '.\{0,80\}<word>.\{0,80\}' docs/claude/` (an entry can be one long line, so a plain `grep` prints pages). Then read the entry itself.
- **A new ruling or note** longer than a few lines goes in the `docs/claude/` file where its neighbours are (a new numbered file once that one passes about 100 KB), with one index line here. A fact of a line or two may stay here in full. Keep this file under about 150 KB.

## Rules

- PR template ruling alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha alpha… → `rules`
## Summary

- what changed gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma gamma… → `summary`

- another beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta beta… → `summary`
