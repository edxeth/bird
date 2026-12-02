// BEGIN ledger scaffold sha256=073b9129697522f5 (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"selected":"chosen","planned":"on the list","skipped":"skipped","failed":"failed","done":"deleted"};
const steps = {"Ev_confirm":"the user asks for a real run","Ev_found_own":"the post turns out to be the user's own and inside the dates","Ev_found_excluded":"the post turns out to be left out","Ev_look_up_fails":"the post cannot be used","Ev_x_accepts":"X accepts the deletion","Ev_x_refuses":"X refuses the deletion","Ev_its_repost_stays":"undoing the user's repost of the post failed in this run","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: the table's name, and for a run after a dry run whether that dry run listed the post and how this run chose it.
const handSteps = { Confirm: "the user asks for a real run", LookUp: "the program looks the post up", Accept: "X accepts the deletion", Refuse: "X refuses the deletion", KeepForRepost: "the undo of the user's repost of the post failed, so the post is kept", RunEnds: "the dry run ends and the user runs the command again", Stay: "nothing more happens" };
export const state = (v) =>
  tableState(v) +
  (v.afterDryRun
    ? (v.listed ? ", listed by the dry run" : ", not listed by the dry run") +
      (v.fromTimeline ? ", chosen from the timeline" : ", given by ID")
    : "");
export const step = (action) => handSteps[action.replace(/\(.*$/, "")] ?? tableStep(action);
