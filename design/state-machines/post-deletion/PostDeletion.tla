---- MODULE PostDeletion ----
\* A post chosen for deletion: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=d10ac61f63becbd7 (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn, When_x_accepts__planned__0, When_x_refuses__planned__0, When_its_repost_stays__planned__0

VARIABLE state

\* the machine's states: selected, planned, skipped, failed, done
TableTypeOK == state \in {"selected", "planned", "skipped", "failed", "done"}
TableInit == state = "selected"

\* the user asks for a real run
Ev_confirm ==
    \/ state = "selected" /\ state' = "selected"

\* the post turns out to be the user's own and inside the dates
Ev_found_own ==
    \/ state = "selected" /\ state' = "planned"

\* the post turns out to be left out
Ev_found_excluded ==
    \/ state = "selected" /\ state' = "skipped"

\* the post cannot be used
Ev_look_up_fails ==
    \/ state = "selected" /\ state' = "failed"

\* X accepts the deletion
Ev_x_accepts ==
    \* when the run is a real run and the timeline could be read
    \/ state = "planned" /\ When_x_accepts__planned__0 /\ state' = "done"

\* X refuses the deletion
Ev_x_refuses ==
    \* when the run is a real run and the timeline could be read
    \/ state = "planned" /\ When_x_refuses__planned__0 /\ state' = "failed"

\* undoing the user's repost of the post failed in this run
Ev_its_repost_stays ==
    \* when the run is a real run
    \/ state = "planned" /\ When_its_repost_stays__planned__0 /\ state' = "skipped"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"skipped", "failed", "done"} /\ UNCHANGED state

TableNext == Ev_confirm \/ Ev_found_own \/ Ev_found_excluded \/ Ev_look_up_fails \/ Ev_x_accepts \/ Ev_x_refuses \/ Ev_its_repost_stays \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "planned" /\ ENABLED Ev_confirm) /\ ~(state = "skipped" /\ ENABLED Ev_confirm) /\ ~(state = "failed" /\ ENABLED Ev_confirm) /\ ~(state = "done" /\ ENABLED Ev_confirm) /\ ~(state = "done" /\ ENABLED Ev_found_own) /\ ~(state = "done" /\ ENABLED Ev_found_excluded) /\ ~(state = "done" /\ ENABLED Ev_look_up_fails) /\ ~(state = "selected" /\ ENABLED Ev_x_accepts) /\ ~(state = "selected" /\ ENABLED Ev_x_refuses) /\ ~(state = "selected" /\ ENABLED Ev_its_repost_stays)
NeverReachesSkipped == state # "skipped"
NeverReachesFailed == state # "failed"
NeverReachesDone == state # "done"
\* END ledger scaffold

\* Yours: the hand part.
\* confirmed: this run is a real run (--yes), read once at delete.ts:287.
\* listed: an earlier dry run listed this post. afterDryRun: a dry run came before this run.
\* fromTimeline: this run chose the post from the timeline (--timeline); otherwise it was given the post's ID.
\* IdsOnlyListed: a run given the dry run's IDs chooses only posts that dry run listed (question Q1: the user passes the
\* dry run's IDs, delete.ts:119-124). MC_break_ids.cfg switches it off.
CONSTANT IdsOnlyListed
VARIABLES confirmed, listed, afterDryRun, fromTimeline
hand == <<confirmed, listed, afterDryRun, fromTimeline>>
vars == <<state, confirmed, listed, afterDryRun, fromTimeline>>

\* A first run, or a run after a dry run that did not list this post: given by ID only when IdsOnlyListed is off.
Init == TableInit /\ confirmed = FALSE /\ listed = FALSE /\ afterDryRun \in BOOLEAN /\ fromTimeline \in BOOLEAN
        /\ (IdsOnlyListed /\ afterDryRun => fromTimeline)

\* delete.ts:287: the user asks for a real run before the look-ups (with --timeline it warns, delete.ts:213-217)
Confirm == Ev_confirm /\ confirmed' = TRUE /\ UNCHANGED <<listed, afterDryRun, fromTimeline>>
LookUp == (Ev_found_own \/ Ev_found_excluded \/ Ev_look_up_fails) /\ UNCHANGED hand
\* delete.ts:298-348: only a real run sends anything to X
Accept == confirmed /\ Ev_x_accepts /\ UNCHANGED hand
Refuse == confirmed /\ Ev_x_refuses /\ UNCHANGED hand
\* delete.ts:323-335: undoing the user's repost of this post failed earlier in the run, so the post is kept
\* (owner decision 2026-12-02).
KeepForRepost == confirmed /\ Ev_its_repost_stays /\ UNCHANGED hand
\* The dry run ends and the user runs the command again. Given the dry run's IDs, the new run chooses only a post that
\* dry run listed; with --timeline it chooses from the timeline afresh (delete.ts:239-284) and remembers nothing of
\* the dry run's list.
RunEnds == ~confirmed /\ state \in {"planned", "skipped", "failed"}
           /\ state' = "selected" /\ confirmed' = FALSE /\ listed' = (state = "planned") /\ afterDryRun' = TRUE
           /\ fromTimeline' \in (IF state = "planned" \/ ~IdsOnlyListed THEN BOOLEAN ELSE {TRUE})
Stay == Done /\ UNCHANGED hand

Next == Confirm \/ LookUp \/ Accept \/ Refuse \/ KeepForRepost \/ RunEnds \/ Stay
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ confirmed \in BOOLEAN /\ listed \in BOOLEAN /\ afterDryRun \in BOOLEAN /\ fromTimeline \in BOOLEAN

\* Lead L-dry-run-list-drifts, question Q1: a post that a real run given the dry run's IDs deletes was listed by that
\* dry run.
ListedBeforeDeleted == (state = "done" /\ afterDryRun /\ ~fromTimeline) => listed
====
