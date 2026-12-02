import { assign, setup, transition } from 'xstate';
import type { DeleteItemStatus } from './delete-plan.js';

/**
 * The steps of one post in a delete run, as one XState machine. Its states are the ids of the machine
 * "post-deletion" in design/state-machines.json: selected (chosen, not looked up yet), then the four statuses of the
 * JSON report. `ledger conform` checks it against that machine's model.
 */
export type DeleteItemEvent =
  | { type: 'CONFIRM' }
  | { type: 'FOUND_OWN' }
  | { type: 'FOUND_EXCLUDED' }
  | { type: 'LOOK_UP_FAILS' }
  | { type: 'X_ACCEPTS' }
  | { type: 'X_REFUSES' }
  /** Undoing the user's repost of this post failed in this run, so the post is kept (owner decision 2026-12-02). */
  | { type: 'ITS_REPOST_STAYS' };

type DeleteItemContext = {
  /** The run is a real run (--yes): only then is anything sent to X. */
  confirmed: boolean;
};
// The model's variables listed, afterDryRun and fromTimeline describe earlier runs and how this run chose the post;
// the machine does not hold them (the ledger's model.notInMachine), and conform leaves them free.

export const deleteItemMachine = setup({
  types: { context: {} as DeleteItemContext, events: {} as DeleteItemEvent },
  guards: { isRealRun: ({ context }) => context.confirmed },
  actions: { markRealRun: assign({ confirmed: true }) },
}).createMachine({
  id: 'post-deletion',
  initial: 'selected',
  context: { confirmed: false },
  states: {
    selected: {
      on: {
        CONFIRM: { actions: 'markRealRun' },
        FOUND_OWN: { target: 'planned' },
        FOUND_EXCLUDED: { target: 'skipped' },
        LOOK_UP_FAILS: { target: 'failed' },
      },
    },
    planned: {
      on: {
        X_ACCEPTS: { target: 'done', guard: 'isRealRun' },
        X_REFUSES: { target: 'failed', guard: 'isRealRun' },
        ITS_REPOST_STAYS: { target: 'skipped', guard: 'isRealRun' },
      },
    },
    skipped: { type: 'final' },
    failed: { type: 'final' },
    done: { type: 'final' },
  },
});

type DeleteItemState = 'selected' | DeleteItemStatus;

// The one place for steps: the stored status and the run's mode in, the next status out, or an error naming the post.
function step(postId: string, from: DeleteItemState, event: DeleteItemEvent, confirmed: boolean): DeleteItemStatus {
  const snapshot = deleteItemMachine.resolveState({
    value: from,
    context: { confirmed },
  });
  if (!snapshot.can(event)) {
    throw new Error(`post ${postId}: cannot ${event.type} when ${from}${confirmed ? '' : ' in a dry run'}`);
  }
  const [next] = transition(deleteItemMachine, snapshot, event);
  return next.value as DeleteItemStatus;
}

/** The status of a post after its look-up. The run's mode does not matter for a look-up. */
export function lookUpStatus(
  postId: string,
  event: Extract<DeleteItemEvent['type'], 'FOUND_OWN' | 'FOUND_EXCLUDED' | 'LOOK_UP_FAILS'>,
): DeleteItemStatus {
  return step(postId, 'selected', { type: event }, false);
}

/**
 * The status of a listed post after X answered its deletion, or after the undo of its repost failed so that it is
 * kept; refused unless the run is a real run.
 */
export function deletionStatus(
  postId: string,
  from: DeleteItemStatus,
  event: Extract<DeleteItemEvent['type'], 'X_ACCEPTS' | 'X_REFUSES' | 'ITS_REPOST_STAYS'>,
  confirmed: boolean,
): DeleteItemStatus {
  return step(postId, from, { type: event }, confirmed);
}
