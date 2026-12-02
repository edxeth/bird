// BEGIN ledger scaffold sha256=d10683059e2f0bf6 (generated from the table by ledger scaffold; edit outside these markers)
// Plain words for the checker's charts: each state's name, each event's name.
const states = {"not-following":"not following","following":"following"};
const steps = {"Ev_follow":"the user asks to follow","Ev_unfollow":"the user asks to stop following","Done":"nothing more happens"};
const tableState = (v) => states[v.state];
const tableStep = (action) => steps[action.replace(/\(.*$/, "")] ?? action;
// END ledger scaffold

// Yours: the table's name, what the program said about the last unfollow, and whether an unfollow sent the follow code.
const handSteps = { Follow: "the user asks to follow", UnfollowDone: "the user asks to stop following, and it works", UnfollowFails: "the user asks to stop following, and every route fails", SendsFollowCode: "the unfollow sends the follow code and X follows", AlreadyFollowingAsDone: "X answers the unfollow that the user already follows, and the program reports it done" };
export const state = (v) =>
  tableState(v) +
  (v.asked === "unfollow" ? (v.reported === "ok" ? ", after an unfollow reported done" : ", after a failed unfollow") : "") +
  (v.sentFollowCode ? ", the follow code was sent" : "");
export const step = (action) => handSteps[action.replace(/\(.*$/, "")] ?? tableStep(action);
