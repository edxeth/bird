---- MODULE MediaUpload ----
\* A picture or video being uploaded: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=85327af1de40dbfc (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS DoneOn, When_upload_ends__uploading__0, When_upload_ends__uploading__1

VARIABLE state

\* the machine's states: uploading, processing, ready, failed
TableTypeOK == state \in {"uploading", "processing", "ready", "failed"}
TableInit == state = "uploading"

\* X has received the whole file
Ev_upload_ends ==
    \* when X says it must still process the file
    \/ state = "uploading" /\ When_upload_ends__uploading__0 /\ state' = "processing"
    \* when otherwise
    \/ state = "uploading" /\ When_upload_ends__uploading__1 /\ state' = "ready"

\* X rejects a part of the upload
Ev_upload_fails ==
    \/ state = "uploading" /\ state' = "failed"

\* X reports that processing finished
Ev_x_finishes ==
    \/ state = "processing" /\ state' = "ready"

\* X reports that processing failed
Ev_x_fails ==
    \/ state = "processing" /\ state' = "failed"

\* the program has checked twenty times
Ev_checks_run_out ==
    \/ state = "processing" /\ state' = "failed"

\* an end state stays as it is, so that only a state that is not an end can deadlock
\* DoneOn is TRUE in every config but MC_break_stuck.cfg, which switches it off to show that a stuck state breaks NoDeadlock
Done == DoneOn /\ state \in {"ready", "failed"} /\ UNCHANGED state

TableNext == Ev_upload_ends \/ Ev_upload_fails \/ Ev_x_finishes \/ Ev_x_fails \/ Ev_checks_run_out \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == ~(state = "uploading" /\ ENABLED Ev_x_finishes) /\ ~(state = "uploading" /\ ENABLED Ev_x_fails) /\ ~(state = "uploading" /\ ENABLED Ev_checks_run_out) /\ ~(state = "processing" /\ ENABLED Ev_upload_ends) /\ ~(state = "processing" /\ ENABLED Ev_upload_fails) /\ ~(state = "ready" /\ ENABLED Ev_upload_ends) /\ ~(state = "ready" /\ ENABLED Ev_upload_fails) /\ ~(state = "ready" /\ ENABLED Ev_x_finishes) /\ ~(state = "ready" /\ ENABLED Ev_x_fails) /\ ~(state = "ready" /\ ENABLED Ev_checks_run_out) /\ ~(state = "failed" /\ ENABLED Ev_upload_ends) /\ ~(state = "failed" /\ ENABLED Ev_upload_fails) /\ ~(state = "failed" /\ ENABLED Ev_x_finishes) /\ ~(state = "failed" /\ ENABLED Ev_x_fails) /\ ~(state = "failed" /\ ENABLED Ev_checks_run_out)
NeverReachesReady == state # "ready"
NeverReachesFailed == state # "failed"
\* END ledger scaffold

\* Yours: the hand part. gaveUp: the program stopped checking without a finished answer (media.ts:111, 149-160).
\* FailsWhenUnfinished: an upload whose checks ran out, or whose last check said failed, fails (media.ts:151-160,
\* question Q6). MC_break_ready.cfg switches it off: such an upload counts as ready, as before the fix.
CONSTANT FailsWhenUnfinished
VARIABLE gaveUp
vars == <<state, gaveUp>>
Init == TableInit /\ gaveUp = FALSE
GiveUp == Ev_checks_run_out /\ gaveUp' = TRUE
GiveUpAsReady == ~FailsWhenUnfinished /\ state = "processing" /\ state' = "ready" /\ gaveUp' = TRUE
Steps == (Ev_upload_ends \/ Ev_upload_fails \/ Ev_x_finishes \/ Ev_x_fails \/ Done) /\ UNCHANGED gaveUp
Next == GiveUp \/ GiveUpAsReady \/ Steps
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ gaveUp \in BOOLEAN
\* Lead L-gives-up-as-ready: an upload counts as ready only when the program did not give up on it: X reported that
\* processing finished, or the upload never needed processing (its last step reports no processing).
ReadyMeansFinished == state = "ready" => ~gaveUp
====
