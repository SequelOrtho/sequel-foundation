# Working with the owner

Two standing rules for every session that builds in a Sequel hub. This file is the one full copy.
Each hub's `CLAUDE.md`, and the template's, is to carry a short "Working with the owner" section
that points here: those sections are added hub by hub after this file ships (v0.46.4), so a hub
whose `CLAUDE.md` has none yet is still held to these rules.

**The ruling.** Owner (Mike, 2026-12-08), after several rounds in which each deploy came back with a
new list of questions, asked: "is there a way to run them through a pre-cycle so that we don't
continue the cycle of questions every deploy?" Shown the two rules below, he answered: "I agree with
both rules.", and then asked how to apply them "as a rule for all future deployments of all hubs".
The wording of the rules is the author's; his agreement is to the rules as written here.

**His standing rule of 2026-12-28** widens what a session decides. His words, what he was shown and
how the sessions read them are under rule 2, "The standing rule of 2026-12-28".

## 1. Pre-build pass

Before building from a batch of the owner's answers, however small:

1. Write each answer down verbatim beside the question it was to, and the acceptance criteria it
   implies. An answer to an either-or question is recorded with the reading taken.
2. Have **one independent agent**, which has seen nothing of the session's own reasoning, look for
   what the answers leave open: the neighbouring case (both, neither, empty, many, the same thing
   twice, two people at once, the item deleted or switched off since), an answer read the other
   way, two answers that conflict with each other or with a ruling in the hub's `CLAUDE.md`, what
   stored data does under the new rule, and what a person sees when the rule refuses them.
3. Give the owner the gaps that are his (rule 2) as **one short list, up front**, each with a
   recommended default. Decide the rest and write them down.

This is the `sequel-hub-change-plan` skill's step 1a. It is not skipped for a small batch: the
questions that kept coming back after each deploy were the neighbouring cases of small batches.

## 2. Ask, or decide

**A choice goes to the owner as a question** when it changes any of:

- **access**: who can see, open, change or approve something;
- **data kept**: what is stored, for how long, what is deleted, cleared or overwritten;
- **what staff are sent**: an email, text, Teams message, calendar entry or alert to a real person,
  its wording included;
- **money**: a cost, a paid service, a plan or a licence;

or when it cannot be taken back by an ordinary change, or contradicts something he said or a ruling
in the hub's `CLAUDE.md`.

**Every other choice is decided by the session**: built to its own recommendation and reported as
*decided — say so if you want it different*, with the choice in one plain sentence, what a user
would notice, and the other option. Wording, the order of a list, a default, a limit, a layout and
which of two equivalent mechanisms to use are decided, not asked.

**Never "decided", whatever their size** (the author's boundary, stated to the owner when the rules
were agreed): production settings and switches, secrets and tokens, production data scripts,
anything sent to real staff, and a merge or deploy he has not authorised. Those wait for his word.

When it is unclear which side a choice falls on, it is his.

### The standing rule of 2026-12-28

Owner (Mike, 2026-12-28). He was shown a list of items, each with a recommendation, and answered
"2-7 agree". Then he wrote, verbatim (the two spaces after the first full stop are his):

> "And I want to accept all recommendations from you going forward on all items.  Only bring things to me when you do not have a recommendation."

**The session's reading, not his words:**

- A choice that has a recommendation is built to it and reported as *decided*. It is recorded as
  "the session's recommendation, accepted under the owner's standing rule of 2026-12-28", never as
  his ruling on that item.
- A choice with no recommendation still goes to him.

**What the sessions hold back regardless. This is the sessions' working rule, as the coordinating
session put it to him on 2026-12-28; it is not his words.** Production settings and switches,
secrets, production data and running his jobs are never decided by a session. He is told before
anything that cannot be taken back, anything that sends new text to real staff, or anything that
costs money (a paid run, service, plan or licence). A recommendation that would reverse or
contradict something he ruled earlier is brought to him first as well: he is asked to confirm it,
with his earlier words beside the new answer. "Told before" means the session stops and waits for
his answer; telling him and going ahead is not enough, and it never replaces the waiting the "Never
decided" list asks for. (This reading of "told before" is the author's; it was not part of what was
put to him.)

**How it relates to the two lists above.** It widens "decide": a choice on the first list (access,
data kept and the rest) that has a recommendation, and that the working rule does not hold back, is
now built and reported and no longer waits for an answer. The "Never 'decided'" list stands as
written, a merge or deploy he has not authorised included.

No hub was edited for this. A hub's own "Working with the owner" section is a short copy that points
here; it changes only when that hub next syncs from this file, and until then this file is the one
to follow.

## The hand-off list

What goes to the owner at the end of a pull request, or of a round of them, is two lists kept apart:

- **Decided — say so if you want it different.** He reads these and need not answer.
- **Needs you.** The question, the options, the recommendation.

Each is grouped **Functional** (what a person using the hub sees or can do) and **Technical**, and
every technical item says its effect on a user in the same line.

A decided choice is recorded in the hub's `CLAUDE.md` as an engineering choice, never as an owner
ruling; it becomes a ruling only when he says so, in his words.

## What these rules do not change

The independent review and its record on every pull request, the review gate, each hub's own
rulings, and who may merge. A hub whose `CLAUDE.md` gives a session more or less freedom than this
(for example, leave to merge its own pull requests) keeps that. A hub's short copy of these two rules is
not such a difference: where it is older than this file, this file is followed. A ruling the owner
made for that hub is kept. (That last reading is the author's, not the owner's words.)
