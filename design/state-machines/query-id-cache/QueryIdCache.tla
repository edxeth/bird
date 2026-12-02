---- MODULE QueryIdCache ----
\* The saved list of request codes: the table's part is generated; the rest is yours.
EXTENDS Naturals
\* BEGIN ledger scaffold sha256=1ea27d18917b747a (generated from the table by ledger scaffold; edit outside these markers)
CONSTANTS When_refresh__none__0, When_refresh__none__1, When_refresh__fresh__0, When_refresh__fresh__1, When_refresh__stale__0, When_refresh__stale__1, When_time_passes__fresh__0, When_time_passes__fresh__1

VARIABLE state

\* the machine's states: none, fresh, stale
TableTypeOK == state \in {"none", "fresh", "stale"}
TableInit == state = "none"

\* the program fetches new codes from X
Ev_refresh ==
    \* when X's code files hold at least one requested operation, in less than a day since the refresh started
    \/ state = "none" /\ When_refresh__none__0 /\ state' = "fresh"
    \* when X's code files hold at least one requested operation, but a day passed since the refresh started
    \/ state = "none" /\ When_refresh__none__1 /\ state' = "stale"
    \* when X's code files hold at least one requested operation, in less than a day since the refresh started
    \/ state = "fresh" /\ When_refresh__fresh__0 /\ state' = "fresh"
    \* when X's code files hold at least one requested operation, but a day passed since the refresh started
    \/ state = "fresh" /\ When_refresh__fresh__1 /\ state' = "stale"
    \* when X's code files hold at least one requested operation, no saved code of another operation is old, and less than a day passed since the refresh started
    \/ state = "stale" /\ When_refresh__stale__0 /\ state' = "fresh"
    \* when X's code files hold at least one requested operation, and an old saved code of another operation stays or a day passed since the refresh started
    \/ state = "stale" /\ When_refresh__stale__1 /\ state' = "stale"

\* time passes
Ev_time_passes ==
    \/ state = "none" /\ state' = "none"
    \* when a day has passed since the codes were fetched
    \/ state = "fresh" /\ When_time_passes__fresh__0 /\ state' = "stale"
    \* when otherwise
    \/ state = "fresh" /\ When_time_passes__fresh__1 /\ state' = "fresh"
    \/ state = "stale" /\ state' = "stale"

\* the table has no end state, so nothing stays as it is
Done == FALSE

TableNext == Ev_refresh \/ Ev_time_passes \/ Done

\* the cells that cannot happen: the event is never enabled in that state
CannotHappen == TRUE
NeverReachesStale == state # "stale"
\* END ledger scaffold

\* Yours: the hand part. Two operations stand for the thirty: the query-ids command asks for some, a failing request
\* for all (twitter-client-base.ts:51-61, query-ids.ts:34-52). Two bird processes refresh the one file.
\* saved: the operations whose codes the file holds. old: the saved codes fetched more than a day ago (the truth).
\* lostUnrequested: a write dropped the code of an operation it was not asked for.
\* run[p]: process p's refresh. A refresh notes the time and then finds codes over the network
\* (runtime-query-ids.ts:418-424); days can pass meanwhile (aged). Then it writes (runtime-query-ids.ts:432-439).
\* KeepsOthers: the saved codes of operations not asked for stay (runtime-query-ids.ts:260-294, question Q5).
\* KeepsAge: each kept code keeps its own fetch time and the file is dated by its oldest code (runtime-query-ids.ts:260-294).
\* DatesFromStart: a found code is dated from the start of its refresh, not from the write (review F9).
\* LockedWrite: the read, merge and write of the file is one step. It stands for the lock file (file-lock.ts:93-139),
\* which only keeps processes on one host apart: a lock is taken over only when its owner's process on this host is
\* dead; an owner on another host is waited for; three processes that take over one dead lock at the same moment are
\* not covered. Off (MC_break_lock.cfg), a refresh reads the file, and writes what it read later.
Ops == {"a", "b"}
Procs == {"p1", "p2"}
Idle == [phase |-> "idle", requested |-> {}, found |-> {}, aged |-> FALSE, base |-> {}]
CONSTANTS KeepsOthers, KeepsAge, DatesFromStart, LockedWrite
VARIABLES saved, old, lostUnrequested, run
vars == <<state, saved, old, lostUnrequested, run>>
Init == TableInit /\ saved = {} /\ old = {} /\ lostUnrequested = FALSE /\ run = [p \in Procs |-> Idle]
\* The refresh notes the time and finds some of the operations it asks for; a refresh that finds none ends without a
\* write and is left out.
Discover(p) == /\ run[p].phase = "idle"
               /\ \E requested \in (SUBSET Ops) \ {{}} : \E found \in (SUBSET requested) \ {{}} :
                    run' = [run EXCEPT ![p] = [Idle EXCEPT !.phase = "found", !.requested = requested, !.found = found]]
               /\ UNCHANGED <<state, saved, old, lostUnrequested>>
\* Only with LockedWrite off: the refresh reads the file and writes later.
ReadUnlocked(p) == /\ ~LockedWrite /\ run[p].phase = "found"
                   /\ run' = [run EXCEPT ![p].phase = "read", ![p].base = saved]
                   /\ UNCHANGED <<state, saved, old, lostUnrequested>>
Write(p) == /\ run[p].phase = IF LockedWrite THEN "found" ELSE "read"
            /\ LET r == run[p]
                   base == IF LockedWrite THEN saved ELSE r.base
                   kept == IF KeepsOthers THEN base \ r.requested ELSE {}
                   \* the found codes are old when a day passed since the refresh started
                   foundOld == IF r.aged THEN r.found ELSE {}
                   \* what the dates in the file say is old
                   datedOld == (IF KeepsAge THEN old \cap kept ELSE {}) \cup (IF DatesFromStart THEN foundOld ELSE {})
               IN /\ saved' = kept \cup r.found
                  /\ old' = ((old \cap kept) \ r.found) \cup foundOld
                  /\ lostUnrequested' = (lostUnrequested \/ ((saved \ r.requested) \ saved') # {})
                  /\ Ev_refresh
                  /\ state' = IF datedOld # {} THEN "stale" ELSE "fresh"
            /\ run' = [run EXCEPT ![p] = Idle]
Refresh == \E p \in Procs : Discover(p) \/ ReadUnlocked(p) \/ Write(p)
\* runtime-query-ids.ts:385-391: the file is recent while its oldest code is; time makes some saved codes old, and
\* a day can pass during any refresh that runs.
Age == \E aged \in SUBSET saved : \E late \in SUBSET {p \in Procs : run[p].phase # "idle"} :
         /\ old \subseteq aged
         /\ Ev_time_passes
         /\ old' = aged
         /\ run' = [p \in Procs |-> IF p \in late THEN [run[p] EXCEPT !.aged = TRUE] ELSE run[p]]
         /\ state' = IF state = "none" THEN "none" ELSE IF aged # {} THEN "stale" ELSE state
         /\ UNCHANGED <<saved, lostUnrequested>>
Next == Refresh \/ Age
Spec == Init /\ [][Next]_vars
TypeOK == TableTypeOK /\ saved \subseteq Ops /\ old \subseteq saved /\ lostUnrequested \in BOOLEAN
          /\ \A p \in Procs : run[p].phase \in {"idle", "found", "read"} /\ run[p].found \subseteq run[p].requested
\* Lead L-partial-refresh-drops-codes, question Q5: a write never drops the code of an operation it was not asked for.
KeepsUnrequestedCodes == ~lostUnrequested
\* Reviews F5 and F9: the file counts as recent only when none of its codes is old.
RecentMeansAllRecent == state = "fresh" => old = {}
\* A wanted outcome, for the reaches run: a recent list is saved.
NeverFresh == state # "fresh"
====
