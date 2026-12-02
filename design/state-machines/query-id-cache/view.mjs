// BEGIN ledger scaffold sha256=7e05acc38939751c (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"none":"nothing saved","fresh":"saved and recent","stale":"saved but old"};
const steps = {"Ev_refresh":"the program fetches new codes from X","Ev_time_passes":"time passes","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: the table's name, whether the list holds an old code, and whether a refresh dropped an unrequested code.
const handSteps = {
  Discover: "a bird process notes the time and fetches new codes from X",
  ReadUnlocked: "a bird process reads the file without the lock",
  Write: "a bird process saves the codes it found",
  Age: "time passes",
};
const holdsOld = (old) => (Array.isArray(old) ? old.length > 0 : old instanceof Set ? old.size > 0 : old && typeof old === "object" ? Object.keys(old).length > 0 : false);
export const state = (v) =>
  tableState(v) + (holdsOld(v.old) ? ", holding an old code" : "") + (v.lostUnrequested ? ", an unrequested code was dropped" : "");
export const step = (action) => handSteps[action.replace(/\(.*$/, "")] ?? tableStep(action);
