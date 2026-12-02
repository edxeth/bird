// BEGIN ledger scaffold sha256=099ccc54a01bb7a2 (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"uploading":"uploading","processing":"being processed","ready":"ready","failed":"failed"};
const steps = {"Ev_upload_ends":"X has received the whole file","Ev_upload_fails":"X rejects a part of the upload","Ev_x_finishes":"X reports that processing finished","Ev_x_fails":"X reports that processing failed","Ev_checks_run_out":"the program has checked twenty times","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: the table's name, and whether the program gave up checking.
const handSteps = { GiveUp: "the program stops checking", GiveUpAsReady: "the program stops checking and counts the upload as ready", Steps: "X answers", Done: "nothing more happens" };
export const state = (v) => tableState(v) + (v.gaveUp ? ", without a finished answer" : "");
export const step = (action) => handSteps[action.replace(/\(.*$/, "")] ?? tableStep(action);
