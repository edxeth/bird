# State machines: bird

The whole repository: the command-line program and its library (src) and the maintenance scripts (scripts). Leaves out the tests, the website under docs and the X service itself.

Commit 5d51d45c94dd4d1f44c780946cfeaad0b0699686.

## Coverage

- **searched**: src/commands (15 files, by agent). Searched every file for stored flags, retries, waits and writes to X; read in full only the files listed as their own areas. The other commands read from X and print. No machine found.
- **in part**: src/lib/twitter-client-tweet-detail.ts (1 files, by agent). Read the post lookup that the delete command uses (lines 200 to 340); the replies and thread readers were only searched. Machines: post-deletion
- **searched**: src/lib (42 files, by agent). Searched every file for stored flags, retries, waits and writes; read in full only the files listed as their own areas. The rest parse X replies into posts and users. Machines: signed-in-account-id
- **searched**: scripts (3 files, by agent). Searched: two build and maintenance scripts that write the bundled query list and copy files; no machine found. No machine found.
- **in full**: src/cli.ts (1 files, by agent) No machine found.
- **in full**: src/index.ts (1 files, by agent) No machine found.
- **in full**: src/cli (4 files, by agent) Machines: output-mode
- **in full**: src/commands/delete.ts (1 files, by agent) Machines: post-deletion
- **in full**: src/commands/post.ts (1 files, by agent) Machines: tweet-posting
- **in full**: src/commands/query-ids.ts (1 files, by agent) Machines: query-id-cache
- **in full**: src/commands/follow.ts (1 files, by agent) Machines: follow-relationship
- **in full**: src/commands/unbookmark.ts (1 files, by agent) No machine found.
- **in full**: src/lib/delete-plan.ts (1 files, by agent) Machines: post-deletion
- **in full**: src/lib/runtime-query-ids.ts (1 files, by agent) Machines: query-id-cache
- **in full**: src/lib/runtime-features.ts (1 files, by agent) Machines: feature-settings-cache
- **in full**: src/lib/twitter-client-base.ts (1 files, by agent) Machines: query-id-cache, signed-in-account-id
- **in full**: src/lib/twitter-client.ts (1 files, by agent) No machine found.
- **in full**: src/lib/twitter-client-constants.ts (1 files, by agent) No machine found.
- **in full**: src/lib/twitter-client-features.ts (1 files, by agent) No machine found.
- **in full**: src/lib/paginate-cursor.ts (1 files, by agent) Machines: page-reading
- **in full**: src/lib/cookies.ts (1 files, by agent) No machine found.
- **in full**: src/lib/version.ts (1 files, by agent) No machine found.
- **in full**: src/lib/twitter-client-posting.ts (1 files, by agent) Machines: tweet-posting
- **in full**: src/lib/twitter-client-media.ts (1 files, by agent) Machines: media-upload
- **in full**: src/lib/twitter-client-engagement.ts (1 files, by agent) Machines: post-deletion
- **in full**: src/lib/twitter-client-user-tweets.ts (1 files, by agent) Machines: page-reading
- **in full**: src/lib/twitter-client-follow.ts (1 files, by agent) Machines: follow-relationship

## 1. A post chosen for deletion (post-deletion)

- Treatment: modelled
- What a user loses: A post the user did not mean to remove is deleted for good, or the report says a post was handled when it was not.
- Scores: harm high, interleavings 2, no-meaning states 0, modules 3

```mermaid
stateDiagram-v2
  direction LR
  classDef nomeaning fill:#fff3e6,stroke:#e8730c
  classDef end stroke-width:3px
  s0: chosen
  s1: on the list
  s2: skipped
  s3: failed
  s4: deleted
  [*] --> s0
  s0 --> s1: the post turns out to be the user#39;s own and inside the dates
  s0 --> s2: the post turns out to be left out
  s0 --> s3: the post cannot be used
  s1 --> s4: X accepts the deletion
  s1 --> s3: X refuses the deletion
  s1 --> s2: undoing the user#39;s repost of the post failed in this run
  class s2 end
  class s3 end
  class s4 end
```

### Carriers and writers

- Carrier: the status of each chosen post: listed, done, skipped or failed at `src/lib/delete-plan.ts:17-26`, `src/commands/delete.ts:344`, `src/commands/delete.ts:349`
- Carrier: whether the run is a dry run or a real run at `src/commands/delete.ts:296`
- Carrier: the posts already chosen in this run at `src/commands/delete.ts:197-208`, `src/commands/delete.ts:238-240`, `src/commands/delete.ts:287-290`
- Carrier: the error that stops a run whose timeline could not be read at `src/commands/delete.ts:272-285`
- Writer (user action): the look-up of each named post sets its first status at `src/commands/delete.ts:239-269`
- Writer (user action): the plan for one post decides listed, skipped or failed at `src/lib/delete-plan.ts:86-116`
- Writer (user action): the timeline read lists the user's recent posts at `src/commands/delete.ts:273-292`
- Writer (user action): the deletion loop sets done or failed at `src/commands/delete.ts:318-360`

### States

- **chosen** (selected, start): The user named the post, or it is on the part of the timeline the run reads; nobody has looked at it yet.
- **on the list** (planned, normal): The post is the user's own and will be deleted, or the repost undone, when the run is real.
- **skipped** (skipped, end): The post is left alone: X cannot find it, it is outside the dates, it belongs to someone else and came from the timeline, or the run could not undo the user's repost of it.
- **failed** (failed, end): The post could not be handled and the run ends with an error.
- **deleted** (done, end): X accepted the deletion or the undo of the repost.

### Events

- **the user asks for a real run** (confirm, by user action)
- **the post turns out to be the user's own and inside the dates** (found-own, by user action)
- **the post turns out to be left out** (found-excluded, by user action)
- **the post cannot be used** (look-up-fails, by user action)
- **X accepts the deletion** (x-accepts, by other code)
- **X refuses the deletion** (x-refuses, by other code)
- **undoing the user's repost of the post failed in this run** (its-repost-stays, by other code)

### Table

| State | the user asks for a real run | the post turns out to be the user's own and inside the dates | the post turns out to be left out | the post cannot be used | X accepts the deletion | X refuses the deletion | undoing the user's repost of the post failed in this run |
|---|---|---|---|---|---|---|---|
| chosen | moves to chosen — the run becomes a real run that will delete `src/commands/delete.ts:296` | moves to on the list — the post is put on the list: a post to delete, or a repost to undo `src/lib/delete-plan.ts:105-115`, `src/commands/delete.ts:268`, `src/commands/delete.ts:291` | moves to skipped — the post is left alone and reported as skipped with the reason `src/commands/delete.ts:242-249`, `src/lib/delete-plan.ts:92-103` | moves to failed — the post is reported as failed and the run will end with an error `src/commands/delete.ts:251-257`, `src/lib/delete-plan.ts:92-98`, `src/lib/delete-plan.ts:109-111`, `src/commands/delete.ts:259-266` | cannot happen | cannot happen | cannot happen |
| on the list | cannot happen | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | when the run is a real run and the timeline could be read: moves to deleted — the post is reported as deleted, or the repost as undone `src/commands/delete.ts:342-344`<br>when otherwise: refused — a dry run, or a run whose timeline could not be read, sends nothing `src/commands/delete.ts:307-317` | when the run is a real run and the timeline could be read: moves to failed — the post is reported as failed with the reason X gave `src/commands/delete.ts:342`, `src/commands/delete.ts:348-353`<br>when otherwise: refused — a dry run, or a run whose timeline could not be read, sends nothing `src/commands/delete.ts:307-317` | when the run is a real run: moves to skipped — the post is kept and reported as skipped, with the repost whose undo failed as the reason; the other posts are still deleted (owner decision 2026-12-02) `src/commands/delete.ts:323-335`, `src/commands/delete.ts:348-352`<br>when otherwise: refused — a dry run undoes no repost, so no undo can fail `src/commands/delete.ts:307-317` |
| skipped | cannot happen | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — only posts on the list are sent to X `src/commands/delete.ts:297`, `src/commands/delete.ts:320-336` | refused — only posts on the list are sent to X `src/commands/delete.ts:297`, `src/commands/delete.ts:320-336` | refused — only posts on the list are sent to X or kept for a failed undo `src/commands/delete.ts:296`, `src/commands/delete.ts:319-327` |
| failed | cannot happen | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — the post was already chosen in this run, so the second copy is dropped `src/commands/delete.ts:206`, `src/commands/delete.ts:287-289` | refused — only posts on the list are sent to X `src/commands/delete.ts:297`, `src/commands/delete.ts:320-336` | refused — only posts on the list are sent to X `src/commands/delete.ts:297`, `src/commands/delete.ts:320-336` | refused — only posts on the list are sent to X or kept for a failed undo `src/commands/delete.ts:296`, `src/commands/delete.ts:319-327` |
| deleted | cannot happen | cannot happen | cannot happen | cannot happen | refused — only posts on the list are sent to X `src/commands/delete.ts:297`, `src/commands/delete.ts:320-336` | refused — only posts on the list are sent to X `src/commands/delete.ts:297`, `src/commands/delete.ts:320-336` | refused — only posts on the list are sent to X or kept for a failed undo `src/commands/delete.ts:296`, `src/commands/delete.ts:319-327` |

### Kinds of state bug considered

- a combination with no meaning: none. Each post has one status; the kind of change and the original post are set only together with the status that needs them (delete-plan.ts lines 105 to 114).
- a step that nothing checks: none. Every change of status happens in the look-up or in the deletion loop, and the deletion loop takes only listed posts.
- a case that nothing handles: none. Every status is counted in the summary and the report; a post X cannot find is reported as skipped with its reason.
- a stuck state: none. A listed post in a dry run stays listed by design: the run ends there and nothing is changed.
- events in another order: L-own-post-and-its-repost
- check, then act: L-dry-run-list-drifts
- a copy that drifts: none. The program stores no copy of a post's status outside the one list of the run.
- life in the wrong order: none. All look-ups end before the first deletion (delete.ts lines 225 to 288), and the run ends after the report.
- stored state: none. Nothing is stored between runs: each run plans again from X.
- retries and timers: none. The run sends each deletion once and never retries; the wait between deletions only spaces them out.
- a hidden mode: none. The dry-run mode is one value read in one place, before the deletion loop.
- an error path: none. A failed deletion marks only its own post as failed and the run goes on; a timeline error stops the run before any change.
- exits: none. The command holds no lock or busy value that an early exit could leave set.
- siblings: none. The two writers of a post's status, the look-up and the deletion loop, run one after the other in one run.
- pairs: none. No paired operation: a deletion has no counterpart that must follow.
- suspensions: L-post-changes-before-deletion
- overlaps: none. One run handles its own list alone; two runs share no stored value in the program, and X is the only shared place (see the lead about the dry run).
- cases: none. Every place that branches on the status (summary, report, exit code) names each of the four statuses.

### Leads

- **L-dry-run-list-drifts** (check, then act, fixed, replayed): A real run chooses the posts again instead of taking the list the dry run showed. When a new post appears on the timeline between the dry run and the real run, the real run deletes a post the dry run never listed; with a small count it deletes that post instead of the listed ones.
  - States: done
  - Cells: planned × x-accepts
  - Steps:
    1. The dry run reads the newest entry of the user's timeline and lists post 1. `src/commands/delete.ts:273-292`
    2. The user posts again; the real run with the same options reads the timeline afresh and finds the new post first. `src/commands/delete.ts:276-281`
    3. The real run sends every listed post of its own list to X, the new post included. `src/commands/delete.ts:318-344`
  - Gap: The dry run and the real run are two separate runs; in between anyone can post, and the real run reads the timeline again. `src/commands/delete.ts:276-281`
  - Missing: Nothing ties the real run to the list the dry run showed. `src/commands/delete.ts:297`
  - Harm: A post the user never saw in the dry run's list is deleted for good.
  - Replay: `tests/state-machines.replay.test.ts`
  - Fixed in: `5d51d45c94dd4d1f44c780946cfeaad0b0699686`
  - Rule: ListedBeforeDeleted
  - Question: Q1
  - Replay attempt: reproduced `tests/state-machines.replay.test.ts`. The test asserts on the loss.
- **L-own-post-and-its-repost** (events in another order, cleared, read): When one run holds both the user's own post and the user's repost of it, the order of the list decides whether the repost is undone before the post is deleted; when the post goes first, undoing the repost may fail and the run ends with an error although both are gone.
  - Cells: planned × x-refuses
  - Gap: The deletions run one after another in the order of the list; the first one changes what X answers to the second. `src/commands/delete.ts:336-342`
  - Cleared by: `src/commands/delete.ts:319-323`
  - Question: Q2
  - Replay attempt: refused by the code `tests/state-machines.replay.test.ts`, refused at `src/commands/delete.ts:319-323`. The test does not assert on the loss.
- **L-post-changes-before-deletion** (suspensions, cleared, read): Between the look-up of a post and its deletion the run waits; the post may be deleted elsewhere in the meantime. X reports success for a post that no longer exists, so the run says deleted. Its owner cannot change in that time, so no post of another account can be deleted this way.
  - Cells: planned × x-accepts
  - Cleared by: `src/lib/delete-plan.ts:92-98`

### Model

- Spec: [PostDeletion.tla](<state-machines/post-deletion/PostDeletion.tla>), view: [view.mjs](<state-machines/post-deletion/view.mjs>)
- Bounds: One chosen post, through at most the runs that the finite values allow: each run is a dry run or a real run, a dry run may be followed by another run, and that run is given the dry run's IDs or chooses from the timeline again.
- Leaves out: The text and dates of the post, the timeline as a whole, the wait between deletions, the order of the posts in one run (reposts are undone first; a failed undo is the event that keeps the reposted post), the warning a real run with the timeline prints, IDs the user types in that no dry run listed, and how X answers beyond accepting or refusing. A timeline that cannot be read is folded into the refusal of the dry run branch.
- Chart states: chosen → selected; chosen, listed by the dry run, chosen from the timeline → selected; chosen, listed by the dry run, given by ID → selected; chosen, not listed by the dry run, chosen from the timeline → selected; chosen, not listed by the dry run, given by ID → selected; on the list → planned; on the list, listed by the dry run, chosen from the timeline → planned; on the list, listed by the dry run, given by ID → planned; on the list, not listed by the dry run, chosen from the timeline → planned; on the list, not listed by the dry run, given by ID → planned; skipped → skipped; skipped, listed by the dry run, chosen from the timeline → skipped; skipped, listed by the dry run, given by ID → skipped; skipped, not listed by the dry run, chosen from the timeline → skipped; skipped, not listed by the dry run, given by ID → skipped; failed → failed; failed, listed by the dry run, chosen from the timeline → failed; failed, listed by the dry run, given by ID → failed; failed, not listed by the dry run, chosen from the timeline → failed; failed, not listed by the dry run, given by ID → failed; deleted → done; deleted, listed by the dry run, chosen from the timeline → done; deleted, listed by the dry run, given by ID → done; deleted, not listed by the dry run, chosen from the timeline → done; deleted, not listed by the dry run, given by ID → done, lead L-dry-run-list-drifts

- Rule **TypeOK** (type): The machine is always in one of its states.
- Rule **CannotHappen** (type): An event that cannot happen in a state never happens there.
- Rule **NoDeadlock** (deadlock): Every state that is not an end has a way out.
- Rule **NeverReachesSkipped** (rule): The machine never reaches the end state "skipped"; the checker breaks it to show that it can.
- Rule **NeverReachesFailed** (rule): The machine never reaches the end state "failed"; the checker breaks it to show that it can.
- Rule **NeverReachesDone** (rule): The machine never reaches the end state "deleted"; the checker breaks it to show that it can.
- Rule **ListedBeforeDeleted** (rule): A post that a real run given the dry run's IDs deletes was listed by that dry run.

#### Run MC\_code.cfg (code)

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- NoDeadlock: expect holds, verdict holds
- ListedBeforeDeleted: expect holds, verdict holds
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 45 distinct states
- Chart: [MC\_code.cfg](<state-machines/post-deletion/charts/MC_code.svg>)

#### Run MC\_break\_stuck.cfg (broken on purpose)

Differs: An end state may not stay as it is, so the machine gets stuck there.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- NoDeadlock: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 45 distinct states
- Chart: [MC\_break\_stuck.cfg](<state-machines/post-deletion/charts/MC_break_stuck.svg>)

Bug path:

1. chosen (selected)
2. the user asks for a real run: chosen (selected)
3. the program looks the post up: skipped (skipped)

#### Run MC\_break\_ids.cfg (broken on purpose)

Differs: A run given the dry run's IDs may also choose a post the dry run did not list, as a run that chooses from the timeline again does.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- ListedBeforeDeleted: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 54 distinct states
- Chart: [MC\_break\_ids.cfg](<state-machines/post-deletion/charts/MC_break_ids.svg>)

Bug path:

1. chosen, not listed by the dry run, given by ID (selected)
2. the user asks for a real run: chosen, not listed by the dry run, given by ID (selected)
3. the program looks the post up: on the list, not listed by the dry run, given by ID (planned)
4. X accepts the deletion: deleted, not listed by the dry run, given by ID (done)

#### Run MC\_reaches\_skipped.cfg (reaches)

Differs: Shows that the machine can reach skipped.

- NeverReachesSkipped: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 45 distinct states
- Chart: [MC\_reaches\_skipped.cfg](<state-machines/post-deletion/charts/MC_reaches_skipped.svg>)

Bug path:

1. chosen (selected)
2. the program looks the post up: skipped (skipped)

#### Run MC\_reaches\_failed.cfg (reaches)

Differs: Shows that the machine can reach failed.

- NeverReachesFailed: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 45 distinct states
- Chart: [MC\_reaches\_failed.cfg](<state-machines/post-deletion/charts/MC_reaches_failed.svg>)

Bug path:

1. chosen (selected)
2. the program looks the post up: failed (failed)

#### Run MC\_reaches\_done.cfg (reaches)

Differs: Shows that the machine can reach deleted.

- NeverReachesDone: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 45 distinct states
- Chart: [MC\_reaches\_done.cfg](<state-machines/post-deletion/charts/MC_reaches_done.svg>)

Bug path:

1. chosen (selected)
2. the user asks for a real run: chosen (selected)
3. the program looks the post up: on the list (planned)
4. X accepts the deletion: deleted (done)

## 2. Following an account (follow-relationship)

- Treatment: modelled
- What a user loses: The user follows an account they asked to stop following, or is told an unfollow worked when it did not.
- Scores: harm medium, interleavings 0, no-meaning states 0, modules 3

```mermaid
stateDiagram-v2
  direction LR
  classDef nomeaning fill:#fff3e6,stroke:#e8730c
  classDef end stroke-width:3px
  s0: not following
  s1: following
  [*] --> s0
  s0 --> s1: the user asks to follow
  s1 --> s0: the user asks to stop following
```

### Carriers and writers

- Carrier: whether X records that the user follows the account (kept by X, not by the program) at `src/lib/twitter-client-follow.ts:18-48`
- Writer (user action): the follow command asks X to follow at `src/commands/follow.ts:9-37`, `src/commands/follow.ts:69`
- Writer (user action): the unfollow command asks X to stop following at `src/commands/follow.ts:108`
- Writer (user action): the fallback that sends the follow or unfollow request with a list of operation codes at `src/lib/twitter-client-follow.ts:136-242`

### States

- **not following** (not-following, start): The user does not follow the account.
- **following** (following, normal): The user follows the account.

### Events

- **the user asks to follow** (follow, by user action)
- **the user asks to stop following** (unfollow, by user action)

### Table

| State | the user asks to follow | the user asks to stop following |
|---|---|---|
| not following | moves to following — X records the follow and the program says so `src/lib/twitter-client-follow.ts:18-32`, `src/lib/twitter-client-follow.ts:227-242` | when X accepts the unfollow request of an account the user does not follow: moves to not following — the program reports success and nothing changes `src/lib/twitter-client-follow.ts:103-127`<br>when otherwise: moves to not following — both plain unfollow addresses and every unfollow code fail, also when X answers that the user already follows; the program says that the unfollow failed, and nothing changes `src/lib/twitter-client-follow.ts:82-86`, `src/lib/twitter-client-follow.ts:136-225`, `src/lib/twitter-client-follow.ts:227-242` |
| following | moves to following — X answers that the user already follows, and the program reports success `src/lib/twitter-client-follow.ts:80-86` | when X accepts the unfollow request: moves to not following — X removes the follow and the program says so `src/lib/twitter-client-follow.ts:34-48`<br>when otherwise: moves to following — both plain unfollow addresses and every unfollow code fail, also when X answers that the user already follows; the program says that the unfollow failed, and nothing changes `src/lib/twitter-client-follow.ts:82-86`, `src/lib/twitter-client-follow.ts:136-225`, `src/lib/twitter-client-follow.ts:227-242` |

### Kinds of state bug considered

- a combination with no meaning: none. One value, kept by X.
- a step that nothing checks: none. The program never reads the follow record; X decides each request.
- a case that nothing handles: L-digits-taken-as-handle
- a stuck state: none. Both states accept both events.
- events in another order: none. Each request stands alone and X answers an unneeded one with success.
- check, then act: none. The program reads no state before it writes.
- a copy that drifts: none. The program keeps no copy of the follow record.
- life in the wrong order: none. The client is created and used once per command.
- stored state: none. Nothing is stored by the program.
- retries and timers: none. Each address and code is tried once in a fixed order; the list is finite.
- a hidden mode: none. No mode.
- an error path: none. A failure of every route is reported as a failure and exits 1 (follow.ts lines 76 to 79).
- exits: none. No busy value or lock.
- siblings: L-unfollow-sends-follow-code
- pairs: none. Follow and unfollow are separate commands; neither must follow the other.
- suspensions: none. No shared value continues after a wait.
- overlaps: none. The program writes nothing that two runs share.
- cases: none. Each place that branches on follow or unfollow names both.

### Leads

- **L-unfollow-sends-follow-code** (siblings, fixed, replayed): The fallback list of codes for an unfollow ends with the code of the follow operation, while the follow's list holds only follow codes. When both plain unfollow addresses fail and the unfollow code is unknown to X, the program sends the follow code and reports that the unfollow worked. Whether X then follows the account is not known from here; the test shows that the follow code is sent.
  - States: following
  - Cells: following × unfollow, not-following × unfollow
  - Steps:
    1. The user runs unfollow; both plain unfollow addresses fail. `src/lib/twitter-client-follow.ts:34-48`
    2. The fallback tries the unfollow code, which X does not know. `src/lib/twitter-client-follow.ts:142-165`
    3. The next code in the list is the follow operation's code, sent as the unfollow request, and its answer counts as success. `src/lib/twitter-client-follow.ts:227-242`
  - Missing: The list for an unfollow holds only unfollow codes. `src/lib/twitter-client-follow.ts:228-241`
  - Harm: The user may end up following the account they asked to stop following, and is told the unfollow worked.
  - Replay: `tests/state-machines.replay.test.ts`
  - Fixed in: `5d51d45c94dd4d1f44c780946cfeaad0b0699686`
  - Rule: NeverSendsFollowCode
  - Question: Q3
  - Replay attempt: reproduced `tests/state-machines.replay.test.ts`. The test asserts on the loss.
- **L-digits-taken-as-handle** (a case that nothing handles, cleared, read): An account given as digits is first looked up as a user name; when an account has that name, the follow or unfollow goes to that account and not to the account with that number.
  - Cells: following × unfollow, not-following × follow
  - Cleared by: `src/commands/follow.ts:14-18`
  - Question: Q4
  - Replay attempt: refused by the code `tests/commands.follow.test.ts`, refused at `src/commands/follow.ts:14-18`. The test does not assert on the loss.

### Model

- Spec: [FollowRelationship.tla](<state-machines/follow-relationship/FollowRelationship.tla>), view: [view.mjs](<state-machines/follow-relationship/view.mjs>)
- Bounds: One account and one user; any number of follow and unfollow requests, which the finite values bound.
- Leaves out: Which address or code X accepts: each branch of the table is possible, also an unfollow that fails while the user follows. A follow that fails is left out, and a follow is assumed to follow: it sends only follow codes, under the same pairing assumption as the unfollow (a saved follow code is sent only when discovery verified it, and a built-in or verified unfollow code is never sent as a follow; owner decision 2026-12-02). How codes are paired with operations in X's files is assumed, not modelled (see the rule that an unfollow never sends the follow code). The broken runs assume, as the lead says, that X takes the follow code as a follow.
- Chart states: not following → not-following; not following, the follow code was sent → not-following; not following, after an unfollow reported done → not-following; not following, after an unfollow reported done, the follow code was sent → not-following; not following, after a failed unfollow → not-following; not following, after a failed unfollow, the follow code was sent → not-following; following → following; following, the follow code was sent → following; following, after an unfollow reported done → following; following, after an unfollow reported done, the follow code was sent → following, lead L-unfollow-sends-follow-code; following, after a failed unfollow → following; following, after a failed unfollow, the follow code was sent → following, lead L-unfollow-sends-follow-code

- Rule **TypeOK** (type): The machine is always in one of its states.
- Rule **CannotHappen** (type): An event that cannot happen in a state never happens there.
- Rule **NeverSendsFollowCode** (rule): An unfollow never sends the code of the follow operation. This holds under an assumption the model does not check: a saved unfollow code is sent only when discovery found it in the same object as the unfollow's name, and the built-in codes were paired the same way.
- Rule **ReportedUnfollowHolds** (rule): After an unfollow that the program reports as done, the user does not follow the account; a failed unfollow, also one that X answers with "already following", is reported as failed.
- Rule **NeverReachesFollowing** (rule): The machine never reaches the state "following"; the checker breaks it to show that it can.

#### Run MC\_code.cfg (code)

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- NeverSendsFollowCode: expect holds, verdict holds
- ReportedUnfollowHolds: expect holds, verdict holds
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 5 distinct states
- Chart: [MC\_code.cfg](<state-machines/follow-relationship/charts/MC_code.svg>)

#### Run MC\_break\_follow\_code.cfg (broken on purpose)

Differs: The list of codes for an unfollow ends with the follow code again, as before the fix, and X takes it as a follow.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- ReportedUnfollowHolds: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 10 distinct states
- Chart: [MC\_break\_follow\_code.cfg](<state-machines/follow-relationship/charts/MC_break_follow_code.svg>)

Bug path:

1. not following (not-following)
2. the unfollow sends the follow code and X follows: following, after an unfollow reported done, the follow code was sent (following)

#### Run MC\_break\_follow\_code\_sent.cfg (broken on purpose)

Differs: The list of codes for an unfollow ends with the follow code again, as before the fix.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- NeverSendsFollowCode: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 10 distinct states
- Chart: [MC\_break\_follow\_code\_sent.cfg](<state-machines/follow-relationship/charts/MC_break_follow_code_sent.svg>)

Bug path:

1. not following (not-following)
2. the unfollow sends the follow code and X follows: following, after an unfollow reported done, the follow code was sent (following)

#### Run MC\_reaches\_following.cfg (reaches)

Differs: Shows that the user can come to follow the account.

- NeverReachesFollowing: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 5 distinct states
- Chart: [MC\_reaches\_following.cfg](<state-machines/follow-relationship/charts/MC_reaches_following.svg>)

Bug path:

1. not following (not-following)
2. the user asks to follow: following (following)

#### Run MC\_break\_160.cfg (broken on purpose)

Differs: X's answer "already following" to an unfollow counts as a done unfollow, as before the fix.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- ReportedUnfollowHolds: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 6 distinct states
- Chart: [MC\_break\_160.cfg](<state-machines/follow-relationship/charts/MC_break_160.svg>)

Bug path:

1. not following (not-following)
2. the user asks to follow: following (following)
3. X answers the unfollow that the user already follows, and the program reports it done: following, after an unfollow reported done (following)

## 3. The saved list of request codes (query-id-cache)

- Treatment: modelled
- What a user loses: Commands fail or need extra requests because codes the program had saved are dropped or never written.
- Scores: harm medium, interleavings 1, no-meaning states 0, modules 3

```mermaid
stateDiagram-v2
  direction LR
  classDef nomeaning fill:#fff3e6,stroke:#e8730c
  classDef end stroke-width:3px
  s0: nothing saved
  s1: saved and recent
  s2: saved but old
  [*] --> s0
  s0 --> s1: the program fetches new codes from X
  s0 --> s2: the program fetches new codes from X
  s1 --> s2: the program fetches new codes from X<br/>time passes
  s2 --> s1: the program fetches new codes from X
```

### Carriers and writers

- Carrier: the saved list file with its fetch time and codes at `src/lib/runtime-query-ids.ts:144-218`
- Carrier: the list held in memory for the run at `src/lib/runtime-query-ids.ts:364-383`
- Carrier: the queue of refreshes in one run at `src/lib/runtime-query-ids.ts:366-369`, `src/lib/runtime-query-ids.ts:445-463`
- Writer (request): a refresh after a request met a 404 asks for every operation at `src/lib/twitter-client-base.ts:51-61`
- Writer (user action): the query-ids command with --fresh asks for its own list of ten operations at `src/commands/query-ids.ts:34-52`
- Writer (other code): the refresh writes the file and the memory copy at `src/lib/runtime-query-ids.ts:432-440`

### States

- **nothing saved** (none, start): No list of codes is saved, so requests use the codes built into the program.
- **saved and recent** (fresh, normal): A list of codes is saved and is less than a day old.
- **saved but old** (stale, normal): A list of codes is saved and is more than a day old; it is still used.

### Events

- **the program fetches new codes from X** (refresh, by request)
- **time passes** (time-passes, by timer)

### Table

| State | the program fetches new codes from X | time passes |
|---|---|---|
| nothing saved | when X's code files hold at least one requested operation, in less than a day since the refresh started: moves to saved and recent — the codes found replace those of the requested operations, a requested operation not found loses its code, and the saved codes of the other operations stay with their own age `src/lib/runtime-query-ids.ts:260-294`, `src/lib/runtime-query-ids.ts:411-443`<br>when X's code files hold at least one requested operation, but a day passed since the refresh started: moves to saved but old — the codes found are saved, dated from the start of the refresh, so the list counts as old at once `src/lib/runtime-query-ids.ts:418`, `src/lib/runtime-query-ids.ts:432-439`<br>when otherwise: refused — the saved list stays as it was; the run uses the saved or built-in codes `src/lib/runtime-query-ids.ts:420-424`, `src/lib/twitter-client-base.ts:51-61` | moves to nothing saved — nothing is saved, so nothing ages `src/lib/runtime-query-ids.ts:385-391` |
| saved and recent | when X's code files hold at least one requested operation, in less than a day since the refresh started: moves to saved and recent — the codes found replace those of the requested operations, a requested operation not found loses its code, and the saved codes of the other operations stay with their own age `src/lib/runtime-query-ids.ts:260-294`, `src/lib/runtime-query-ids.ts:411-443`<br>when X's code files hold at least one requested operation, but a day passed since the refresh started: moves to saved but old — the codes found are saved, dated from the start of the refresh, so the list counts as old at once `src/lib/runtime-query-ids.ts:418`, `src/lib/runtime-query-ids.ts:432-439`<br>when otherwise: refused — the saved list stays as it was; the run uses the saved or built-in codes `src/lib/runtime-query-ids.ts:420-424`, `src/lib/twitter-client-base.ts:51-61` | when a day has passed since the codes were fetched: moves to saved but old — the saved list counts as old; it is still used `src/lib/runtime-query-ids.ts:385-391`<br>when otherwise: moves to saved and recent — nothing changes `src/lib/runtime-query-ids.ts:385-391` |
| saved but old | when X's code files hold at least one requested operation, no saved code of another operation is old, and less than a day passed since the refresh started: moves to saved and recent — the codes found replace those of the requested operations, a requested operation not found loses its code, and the saved codes of the other operations stay with their own age `src/lib/runtime-query-ids.ts:260-294`, `src/lib/runtime-query-ids.ts:411-443`<br>when X's code files hold at least one requested operation, and an old saved code of another operation stays or a day passed since the refresh started: moves to saved but old — the codes found are saved, and the list still counts as old because it keeps an old code `src/lib/runtime-query-ids.ts:260-294`, `src/lib/runtime-query-ids.ts:385-391`, `src/lib/runtime-query-ids.ts:418`<br>when otherwise: refused — the saved list stays as it was; the run uses the saved or built-in codes `src/lib/runtime-query-ids.ts:420-424`, `src/lib/twitter-client-base.ts:51-61` | moves to saved but old — the list stays old and is still used `src/lib/runtime-query-ids.ts:385-391` |

### Kinds of state bug considered

- a combination with no meaning: none. The file is one record; a file that does not parse reads as nothing saved.
- a step that nothing checks: none. Every write goes through the one refresh function.
- a case that nothing handles: none. The three outcomes of a refresh are each handled by the query-ids command.
- a stuck state: none. Every state accepts a refresh, and a failed refresh leaves the list usable.
- events in another order: none. Refreshes in one run wait in one queue and each judges the list as the one before it left it.
- check, then act: none. The freshness check and the write are in one queued refresh; no other refresh of the run runs in between.
- a copy that drifts: none. The memory copy is set right after the file is written, in the same refresh.
- life in the wrong order: none. The store is created once when the program loads.
- stored state: L-partial-refresh-drops-codes
- retries and timers: none. A refresh is tried once per failing request; the age check reads the clock and starts nothing.
- a hidden mode: none. No mode.
- an error path: none. A refresh that throws leaves the file as it was, and the caller falls back to the built-in codes.
- exits: none. The holder removes the lock file when it is done, and only while the file still holds its own token; a holder that dies leaves it, and a process on the same host takes it over once that process is gone (file-lock.ts lines 93 to 139).
- siblings: L-partial-refresh-drops-codes
- pairs: none. No paired operation.
- suspensions: none. Inside one run, each refresh waits on the network inside the queue. Across runs, a refresh merges with the file as it is under the lock, and dates the codes it found from the start of its refresh.
- overlaps: L-two-runs-write-at-once
- cases: none. The query-ids command names all three outcomes.

### Leads

- **L-partial-refresh-drops-codes** (stored state, fixed, replayed): A refresh writes a new list that holds only the operations it was asked for. The query-ids command asks for ten of the thirty operations, so running it drops the saved codes of the other twenty, and later runs fall back to the built-in codes for them until a request fails and a full refresh runs.
  - States: fresh
  - Cells: fresh × refresh
  - Steps:
    1. A request met a 404 and refreshed every operation; all codes are saved. `src/lib/twitter-client-base.ts:53-61`
    2. The user runs the query-ids command with --fresh, which asks for ten operations. `src/commands/query-ids.ts:34-52`
    3. The refresh writes a list with only those ten codes. `src/lib/runtime-query-ids.ts:477-490`
  - Gap: The full refresh and the command's short refresh happen in separate runs; the later one writes over what the earlier one saved. `src/commands/query-ids.ts:52`
  - Missing: The new list keeps the saved codes of operations it was not asked for. `src/lib/runtime-query-ids.ts:298-303`
  - Harm: Requests for the dropped operations use built-in codes that may be out of date, so they fail once and cost an extra round of requests.
  - Replay: `tests/state-machines.replay.test.ts`
  - Fixed in: `5d51d45c94dd4d1f44c780946cfeaad0b0699686`
  - Rule: KeepsUnrequestedCodes
  - Question: Q5
  - Replay attempt: reproduced `tests/state-machines.replay.test.ts`. The test asserts on the loss.
- **L-two-runs-write-at-once** (overlaps, cleared, read): Two runs of the program can refresh at the same time and write the file at once; a run that reads it in between can see half a file.
  - Cells: fresh × refresh
  - Cleared by: `src/lib/runtime-query-ids.ts:209-218`, `src/lib/runtime-query-ids.ts:432-439`, `src/lib/file-lock.ts:93-139`

### Model

- Spec: [QueryIdCache.tla](<state-machines/query-id-cache/QueryIdCache.tla>), view: [view.mjs](<state-machines/query-id-cache/view.mjs>)
- Bounds: Two operations stand for all of them and two processes for all bird processes; any number of refreshes, each asking for some operations and finding some of those, and passing days, also while a refresh fetches, which the finite values bound.
- Leaves out: Which codes X serves, failed downloads, and a refresh that finds nothing, because it changes nothing. The read, merge and write of the file is one step: that is the lock file, which keeps apart only processes on one host (it is taken over only when its owner's process on this host is dead, an owner on another host is waited for, and three processes that take over one dead lock at the same moment are not covered). The queue of refreshes inside one process is left out.
- Chart states: nothing saved → none; nothing saved, an unrequested code was dropped → none; nothing saved, holding an old code → none; nothing saved, holding an old code, an unrequested code was dropped → none; saved and recent → fresh; saved and recent, an unrequested code was dropped → fresh, lead L-partial-refresh-drops-codes; saved and recent, holding an old code → fresh; saved and recent, holding an old code, an unrequested code was dropped → fresh; saved but old → stale; saved but old, an unrequested code was dropped → stale; saved but old, holding an old code → stale; saved but old, holding an old code, an unrequested code was dropped → stale

- Rule **TypeOK** (type): The machine is always in one of its states.
- Rule **CannotHappen** (type): An event that cannot happen in a state never happens there.
- Rule **NeverFresh** (rule): A recent list is never saved; the checker breaks it to show that one can be.
- Rule **KeepsUnrequestedCodes** (rule): A refresh never drops the saved code of an operation it was not asked for, also when two processes refresh at once.
- Rule **RecentMeansAllRecent** (rule): The saved list counts as recent only when none of its codes is old, also when days passed while a refresh fetched.
- Rule **NeverReachesStale** (rule): The machine never reaches the state "saved but old"; the checker breaks it to show that it can.

#### Run MC\_code.cfg (code)

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- KeepsUnrequestedCodes: expect holds, verdict holds
- RecentMeansAllRecent: expect holds, verdict holds
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 1089 distinct states
- No chart: The checker draws no chart above 500 states when no rule breaks.

#### Run MC\_break\_drop.cfg (broken on purpose)

Differs: A refresh writes only the codes it found, as before the fix.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- KeepsUnrequestedCodes: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 2057 distinct states
- Chart: [MC\_break\_drop.cfg](<state-machines/query-id-cache/charts/MC_break_drop.svg>)

Bug path:

1. nothing saved (none)
2. a bird process notes the time and fetches new codes from X: nothing saved (none)
3. a bird process saves the codes it found: saved and recent (fresh)
4. a bird process notes the time and fetches new codes from X: saved and recent (fresh)
5. a bird process saves the codes it found: saved and recent, an unrequested code was dropped (fresh)

#### Run MC\_break\_age.cfg (broken on purpose)

Differs: A refresh dates the whole list now, so a kept old code counts as recent, as before the fix.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- RecentMeansAllRecent: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 1281 distinct states
- Chart: [MC\_break\_age.cfg](<state-machines/query-id-cache/charts/MC_break_age.svg>)

Bug path:

1. nothing saved (none)
2. a bird process notes the time and fetches new codes from X: nothing saved (none)
3. a bird process saves the codes it found: saved and recent (fresh)
4. a bird process notes the time and fetches new codes from X: saved and recent (fresh)
5. time passes: saved but old, holding an old code (stale)
6. a bird process saves the codes it found: saved and recent, holding an old code (fresh)

#### Run MC\_reaches\_fresh.cfg (reaches)

Differs: Shows that a recent list can be saved.

- NeverFresh: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 1089 distinct states
- Chart: [MC\_reaches\_fresh.cfg](<state-machines/query-id-cache/charts/MC_reaches_fresh.svg>)

Bug path:

1. nothing saved (none)
2. a bird process notes the time and fetches new codes from X: nothing saved (none)
3. a bird process saves the codes it found: saved and recent (fresh)

#### Run MC\_reaches\_stale.cfg (reaches)

Differs: Shows that the machine can reach saved but old.

- NeverReachesStale: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 1089 distinct states
- Chart: [MC\_reaches\_stale.cfg](<state-machines/query-id-cache/charts/MC_reaches_stale.svg>)

Bug path:

1. nothing saved (none)
2. a bird process notes the time and fetches new codes from X: nothing saved (none)
3. a bird process saves the codes it found: saved and recent (fresh)
4. time passes: saved but old, holding an old code (stale)

#### Run MC\_break\_fetch\_age.cfg (broken on purpose)

Differs: A refresh dates the codes it found when it writes them, not from its start, as before the fix.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- RecentMeansAllRecent: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 1569 distinct states
- Chart: [MC\_break\_fetch\_age.cfg](<state-machines/query-id-cache/charts/MC_break_fetch_age.svg>)

Bug path:

1. nothing saved (none)
2. a bird process notes the time and fetches new codes from X: nothing saved (none)
3. time passes: nothing saved (none)
4. a bird process saves the codes it found: saved and recent, holding an old code (fresh)

#### Run MC\_break\_lock.cfg (broken on purpose)

Differs: A refresh reads the file and writes later without the lock, so another process can write in between.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- KeepsUnrequestedCodes: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 24297 distinct states
- Chart: [MC\_break\_lock.cfg](<state-machines/query-id-cache/charts/MC_break_lock.svg>)

Bug path:

1. nothing saved (none)
2. a bird process notes the time and fetches new codes from X: nothing saved (none)
3. a bird process reads the file without the lock: nothing saved (none)
4. a bird process notes the time and fetches new codes from X: nothing saved (none)
5. a bird process reads the file without the lock: nothing saved (none)
6. a bird process saves the codes it found: saved and recent (fresh)
7. a bird process saves the codes it found: saved and recent, an unrequested code was dropped (fresh)

## 4. A picture or video being uploaded (media-upload)

- Treatment: modelled
- What a user loses: A post goes out without its picture or video, or with media that X never finished processing.
- Scores: harm medium, interleavings 0, no-meaning states 0, modules 2

```mermaid
stateDiagram-v2
  direction LR
  classDef nomeaning fill:#fff3e6,stroke:#e8730c
  classDef end stroke-width:3px
  s0: uploading
  s1: being processed
  s2: ready
  s3: failed
  [*] --> s0
  s0 --> s1: X has received the whole file
  s0 --> s2: X has received the whole file
  s0 --> s3: X rejects a part of the upload
  s1 --> s2: X reports that processing finished
  s1 --> s3: X reports that processing failed<br/>the program has checked twenty times
  class s2 end
  class s3 end
```

### Carriers and writers

- Carrier: the processing state X last reported for the upload at `src/lib/twitter-client-media.ts:100-156`
- Carrier: the number of checks made so far at `src/lib/twitter-client-media.ts:110-155`
- Writer (user action): the upload sends the file and then asks X how processing goes at `src/lib/twitter-client-media.ts:29-173`
- Writer (user action): the tweet and reply commands upload each file before they post at `src/commands/post.ts:6-25`

### States

- **uploading** (uploading, start): The file is being sent to X.
- **being processed** (processing, normal): X has the file and is still preparing it.
- **ready** (ready, end): The program treats the file as ready to attach to the post.
- **failed** (failed, end): The upload failed and the post is not sent.

### Events

- **X has received the whole file** (upload-ends, by other code)
- **X rejects a part of the upload** (upload-fails, by other code)
- **X reports that processing finished** (x-finishes, by other code)
- **X reports that processing failed** (x-fails, by other code)
- **the program has checked twenty times** (checks-run-out, by timer)

### Table

| State | X has received the whole file | X rejects a part of the upload | X reports that processing finished | X reports that processing failed | the program has checked twenty times |
|---|---|---|---|---|---|
| uploading | when X says it must still process the file: moves to being processed — the program starts asking X how processing goes `src/lib/twitter-client-media.ts:108-112`<br>when otherwise: moves to ready — the upload counts as ready `src/lib/twitter-client-media.ts:109`, `src/lib/twitter-client-media.ts:157-169` | moves to failed — the post is not sent and the user sees the error `src/lib/twitter-client-media.ts:49-52`, `src/lib/twitter-client-media.ts:81-84`, `src/lib/twitter-client-media.ts:95-98`, `src/commands/post.ts:17-21` | cannot happen | cannot happen | cannot happen |
| being processed | cannot happen | cannot happen | moves to ready — the upload counts as ready `src/lib/twitter-client-media.ts:112` | moves to failed — the post is not sent and the user sees X's reason, also when the answer comes with the twentieth check `src/lib/twitter-client-media.ts:113-116`, `src/lib/twitter-client-media.ts:113-116`, `src/commands/post.ts:17-21` | moves to failed — after twenty checks X has not said that processing succeeded (a reply without a processing state counts as such a check); the upload fails, the post is not sent and the user sees why `src/lib/twitter-client-media.ts:117-122`, `src/commands/post.ts:17-21` |
| ready | cannot happen | cannot happen | cannot happen | cannot happen | cannot happen |
| failed | cannot happen | cannot happen | cannot happen | cannot happen | cannot happen |

### Kinds of state bug considered

- a combination with no meaning: none. One reported state and one counter, both local to the upload.
- a step that nothing checks: none. Each answer is read inside the loop.
- a case that nothing handles: none. States other than finished and failed are treated as still in progress, which is what they mean.
- a stuck state: none. The loop is bounded by twenty checks.
- events in another order: none. One upload asks one question at a time.
- check, then act: none. Nothing else writes the upload's state.
- a copy that drifts: none. No stored copy.
- life in the wrong order: none. The upload ends before the post is sent (post.ts lines 60 and 108).
- stored state: none. Nothing is stored; an interrupted upload leaves only a file at X that is never posted.
- retries and timers: L-gives-up-as-ready
- a hidden mode: none. No mode.
- an error path: none. Every failed answer returns an error and the command exits (post.ts lines 18 to 21).
- exits: L-gives-up-as-ready
- siblings: none. One writer.
- pairs: none. No paired operation.
- suspensions: none. Nothing else changes the upload while the program waits.
- overlaps: none. Each file is uploaded alone, one after another (post.ts lines 16 to 23).
- cases: none. The two end answers are handled; every other answer means keep waiting.

### Leads

- **L-gives-up-as-ready** (retries and timers, cleared, checked): When X is still processing after twenty checks, or its last answer says processing failed, the program stops checking and reports the upload as ready; the post is then sent with a file X has not prepared.
  - States: ready
  - Cells: processing × checks-run-out, processing × x-fails
  - Cleared by: `src/lib/twitter-client-media.ts:117-122`
  - Rule: ReadyMeansFinished
  - Question: Q6
  - Replay attempt: refused by the code `tests/twitter-client.media.test.ts`, refused at `src/lib/twitter-client-media.ts:117-122`. The test does not assert on the loss.

### Model

- Spec: [MediaUpload.tla](<state-machines/media-upload/MediaUpload.tla>), view: [view.mjs](<state-machines/media-upload/view.mjs>)
- Bounds: One upload; the twenty checks are one event, so the count itself is not modelled.
- Leaves out: The bytes, the parts of the upload, the wait between checks and the description text that follows a picture.
- Chart states: uploading → uploading; uploading, without a finished answer → uploading; being processed → processing; being processed, without a finished answer → processing; ready → ready; ready, without a finished answer → ready, lead L-gives-up-as-ready; failed → failed; failed, without a finished answer → failed

- Rule **TypeOK** (type): The machine is always in one of its states.
- Rule **CannotHappen** (type): An event that cannot happen in a state never happens there.
- Rule **NoDeadlock** (deadlock): Every state that is not an end has a way out.
- Rule **NeverReachesReady** (rule): The machine never reaches the end state "ready"; the checker breaks it to show that it can.
- Rule **NeverReachesFailed** (rule): The machine never reaches the end state "failed"; the checker breaks it to show that it can.
- Rule **ReadyMeansFinished** (rule): An upload counts as ready only when the program did not give up on it: X reported that processing finished, or the upload never needed processing (its last step reports no processing, as for most pictures).

#### Run MC\_code.cfg (code)

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- NoDeadlock: expect holds, verdict holds
- ReadyMeansFinished: expect holds, verdict holds
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 5 distinct states
- Chart: [MC\_code.cfg](<state-machines/media-upload/charts/MC_code.svg>)

#### Run MC\_break\_stuck.cfg (broken on purpose)

Differs: An end state may not stay as it is, so the machine gets stuck there.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- NoDeadlock: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 5 distinct states
- Chart: [MC\_break\_stuck.cfg](<state-machines/media-upload/charts/MC_break_stuck.svg>)

Bug path:

1. uploading (uploading)
2. X answers: ready (ready)

#### Run MC\_break\_ready.cfg (broken on purpose)

Differs: When the checks run out or the last check says failed, the upload counts as ready, as before the fix.

- TypeOK: expect holds, verdict holds
- CannotHappen: expect holds, verdict holds
- ReadyMeansFinished: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 6 distinct states
- Chart: [MC\_break\_ready.cfg](<state-machines/media-upload/charts/MC_break_ready.svg>)

Bug path:

1. uploading (uploading)
2. X answers: being processed (processing)
3. the program stops checking and counts the upload as ready: ready, without a finished answer (ready)

#### Run MC\_reaches\_ready.cfg (reaches)

Differs: Shows that the machine can reach ready.

- NeverReachesReady: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 5 distinct states
- Chart: [MC\_reaches\_ready.cfg](<state-machines/media-upload/charts/MC_reaches_ready.svg>)

Bug path:

1. uploading (uploading)
2. X answers: ready (ready)

#### Run MC\_reaches\_failed.cfg (reaches)

Differs: Shows that the machine can reach failed.

- NeverReachesFailed: expect breaks, verdict breaks
- Engine TLC2 Version 2.19 of 08 August 2024 (everystate 0.4.5), 5 distinct states
- Chart: [MC\_reaches\_failed.cfg](<state-machines/media-upload/charts/MC_reaches_failed.svg>)

Bug path:

1. uploading (uploading)
2. X answers: failed (failed)

## 5. A new post or reply being sent (tweet-posting)

- Treatment: pending. found, not traced yet
- What a user loses: A post is sent twice, or the user is told it failed when it went out.

## 6. Reading a timeline page by page (page-reading)

- Treatment: pending. found, not traced yet
- What a user loses: Posts are skipped or the user is told the timeline ended when it did not.

## 7. The saved request settings (feature-settings-cache)

- Treatment: pending. found, not traced yet
- What a user loses: Requests are sent with old settings after the user refreshed them.

## 8. The signed-in account number (signed-in-account-id)

- Treatment: pending. found, not traced yet
- What a user loses: Requests go out without naming the signed-in account.

## 9. How output is shown (output-mode)

- Treatment: pending. found, not traced yet
- What a user loses: Output is shown in colours or symbols the user switched off.

## Questions

### Q1: When a real run (--yes) after a dry run finds posts that the dry run did not list, for example a post written in between, should it delete them?

- Leads: post-deletion/L-dry-run-list-drifts
- Option keep: Yes, as today: a real run chooses the posts again; say so in the help.
- Option pipe-the-list: Only through the list: tell users to pass the dry run's list of IDs to the real run (--json, then --stdin), and warn when --yes is used with --timeline.
- Option plan-file: Only listed posts: the dry run saves its list and the real run deletes only posts on it.
- Recommended: Only through the list: tell users to pass the dry run's list of IDs to the real run (--json, then --stdin), and warn when --yes is used with --timeline.
- Because: The help already tells the user to run the dry run first and check the list (delete.ts line 117), so a user expects the checked list to be what is deleted; passing the IDs uses options the command already has and stores nothing new.
- At: `src/commands/delete.ts:118`
- Answer: Only through the list: tell users to pass the dry run's list of IDs to the real run (--json, then --stdin), and warn when --yes is used with --timeline.

### Q2: When one run removes both a post of yours and your repost of it, should the repost be undone first, and should a failed undo after the post is gone count as a failure?

- Leads: post-deletion/L-own-post-and-its-repost
- Option undo-first: Undo reposts before deleting posts in the same run, so the order of the list does not matter.
- Option keep: Keep the order of the list and report whatever X answers.
- Recommended: Undo reposts before deleting posts in the same run, so the order of the list does not matter.
- Because: The run already reports each undo and deletion separately (delete.ts lines 287 to 309); undoing first makes the result the same in every order and needs no new stored value.
- Answer: Undo reposts before deleting posts in the same run, so the order of the list does not matter.

### Q3: When an unfollow cannot use its usual routes, should it ever send the request code that X uses for following?

- Leads: follow-relationship/L-unfollow-sends-follow-code
- Option remove: No: an unfollow tries only unfollow codes, and fails when none works.
- Option keep: Keep the list as it is.
- Recommended: No: an unfollow tries only unfollow codes, and fails when none works.
- Because: The follow's own list holds only follow codes (twitter-client-follow.ts line 222), and the unfollow already fails when every route fails, so removing the follow code keeps the error path the command has.
- At: `src/lib/twitter-client-follow.ts:228-241`
- Answer: No: an unfollow tries only unfollow codes, and fails when none works.

### Q4: When the user gives an account as digits and an account also has those digits as its name, which account should follow and unfollow act on?

- Leads: follow-relationship/L-digits-taken-as-handle
- Option number: The account with that number, as the help text says (user ID).
- Option name: The account with that name, as today.
- Recommended: The account with that number, as the help text says (user ID).
- Because: The help names the argument 'Username (with or without @) or user ID', and plain digits read as an ID; an at sign still selects the name.
- At: `src/commands/follow.ts:14-33`
- Answer: The account with that number, as the help text says (user ID).

### Q5: When the query-ids command refreshes its ten operations, should the other saved codes stay?

- Leads: query-id-cache/L-partial-refresh-drops-codes
- Option merge: Yes: a refresh keeps the saved codes of operations it was not asked for.
- Option all: The command refreshes every operation, as a failing request does.
- Option keep: Keep: the list holds only what the last refresh asked for.
- Recommended: Yes: a refresh keeps the saved codes of operations it was not asked for.
- Because: The command's warning says bird uses its built-in codes only for operations missing from the bundles (query-ids.ts lines 70 to 77), not for operations it never asked about.
- At: `src/commands/query-ids.ts:70-77`
- Answer: Yes: a refresh keeps the saved codes of operations it was not asked for.

### Q6: When X has not finished preparing a picture or video after twenty checks, or its last answer is a failure, what should happen to the post?

- Leads: media-upload/L-gives-up-as-ready
- Option fail: The upload fails with a message, and the post is not sent.
- Option keep: Send the post anyway, as today.
- Recommended: The upload fails with a message, and the post is not sent.
- Because: A failure reported before the twentieth check already stops the post (twitter-client-media.ts lines 109 to 112); the same answer one check later should not send it.
- At: `src/lib/twitter-client-media.ts:108-156`
- Answer: The upload fails with a message, and the post is not sent.

