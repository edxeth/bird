---- MODULE FollowRelationship ----
\* Following an account: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=60fcbff3b2c78a39 (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS When_unfollow__following__0, When_unfollow__following__1, When_unfollow__not_following__0, When_unfollow__not_following__1

VARIABLE state

\* the machine's states: not-following, following
TableTypeOK == state \in {"not-following", "following"}
TableInit == state = "not-following"

\* the user asks to follow
Ev_follow ==
    \/ state = "not-following" /\ state' = "following"
    \/ state = "following" /\ state' = "following"

\* the user asks to stop following
Ev_unfollow ==
    \* when X accepts the unfollow request
    \/ state = "following" /\ When_unfollow__following__0 /\ state' = "not-following"
    \* when otherwise
    \/ state = "following" /\ When_unfollow__following__1 /\ state' = "following"
    \* when X answers that the user does not follow the account
    \/ state = "not-following" /\ When_unfollow__not_following__0 /\ state' = "not-following"
    \* when otherwise
    \/ state = "not-following" /\ When_unfollow__not_following__1 /\ state' = "not-following"

\* the table has no end state, so nothing stays as it is
Done == FALSE

TableNext == Ev_follow \/ Ev_unfollow \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == TRUE
NeverReachesFollowing == state # "following"
\* END ledger scaffold

\* Yours: the hand part. asked: the last request the user made. reported: what the program said about the last
\* unfollow. sentFollowCode: an unfollow sent the code of the follow operation.
\* UnfollowOnlyCodes: an unfollow sends only unfollow codes (twitter-client-follow.ts:227-242, question Q3). It stands
\* for an assumption on how codes are paired with operations, which this model does not check: the saved unfollow code
\* is sent only when discovery found it as a key of the same object as the unfollow's name (query-id-extract.ts), the
\* built-in code was paired the same way by the updater (scripts/update-query-ids.ts), and the hand-written fallback is
\* an unfollow code. Bundle text that pairs them otherwise, such as a whole object written inside a string, breaks the
\* assumption. The broken configs switch it off: the list ends with the follow code again, and X takes it as a follow.
\* Follow assumes the mirror image, also unchecked here: a follow sends only follow codes, a saved one only when
\* discovery verified it, and never a built-in or verified unfollow code (same lines, owner decision 2026-12-02).
\* AlreadyFollowingFails: X's answer "already following" (error 160) to an unfollow is a failed route, not a done
\* unfollow (twitter-client-follow.ts:82-86). MC_break_160.cfg switches it off, as before the fix.
CONSTANTS UnfollowOnlyCodes, AlreadyFollowingFails
VARIABLES asked, reported, sentFollowCode
vars == <<state, asked, reported, sentFollowCode>>
Init == TableInit /\ asked = "nothing" /\ reported = "none" /\ sentFollowCode = FALSE
Follow == Ev_follow /\ asked' = "follow" /\ reported' = "none" /\ UNCHANGED sentFollowCode
\* X accepts the unfollow: the program reports success.
UnfollowDone == Ev_unfollow /\ state' = "not-following" /\ asked' = "unfollow" /\ reported' = "ok" /\ UNCHANGED sentFollowCode
\* Every unfollow route fails, also when X answers that the user already follows: nothing changes and the program
\* reports the failure (twitter-client-follow.ts:136-225).
UnfollowFails == Ev_unfollow /\ state' = state /\ asked' = "unfollow" /\ reported' = "failed" /\ UNCHANGED sentFollowCode
SendsFollowCode == ~UnfollowOnlyCodes /\ state' = "following" /\ asked' = "unfollow" /\ reported' = "ok" /\ sentFollowCode' = TRUE
\* Only with AlreadyFollowingFails off: X answers that the user already follows, and the program reports success.
AlreadyFollowingAsDone == ~AlreadyFollowingFails /\ state = "following" /\ Ev_unfollow /\ state' = state
                          /\ asked' = "unfollow" /\ reported' = "ok" /\ UNCHANGED sentFollowCode
Next == Follow \/ UnfollowDone \/ UnfollowFails \/ SendsFollowCode \/ AlreadyFollowingAsDone
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ asked \in {"nothing", "follow", "unfollow"} /\ reported \in {"none", "ok", "failed"} /\ sentFollowCode \in BOOLEAN
\* Lead L-unfollow-sends-follow-code, question Q3: an unfollow never sends the follow code (under UnfollowOnlyCodes).
NeverSendsFollowCode == ~sentFollowCode
\* Q3: an unfollow reported as done leaves the user not following; a failed one is reported as failed.
ReportedUnfollowHolds == (asked = "unfollow" /\ reported = "ok") => state = "not-following"
====
