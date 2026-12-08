import type { Resume, SubscriptionEvent } from "@capinaut/contracts";

/**
 * What a Client knows about one subscription: the last value it was sent and
 * where to resume from. This is the view on screen, not a replica: it is
 * rebuilt from the Host whenever the Host can't resume.
 */
export interface SubscriptionState<A> {
  readonly position: Resume | undefined;
  readonly value: A | undefined;
  /** How many snapshots arrived; a resume that needed none leaves it unchanged. */
  readonly snapshots: number;
}

export const emptySubscription = <A>(): SubscriptionState<A> => ({
  position: undefined,
  value: undefined,
  snapshots: 0,
});

/** Applies one event, or answers "gap" when an update is missing and the subscription must restart. */
export const applyEvent = <A>(
  state: SubscriptionState<A>,
  event: SubscriptionEvent<A>,
): SubscriptionState<A> | "gap" => {
  if (event._tag === "Snapshot") {
    return { position: { epoch: event.epoch, seq: event.seq }, value: event.value, snapshots: state.snapshots + 1 };
  }
  const at = state.position;
  if (at === undefined || at.epoch !== event.epoch || event.seq !== at.seq + 1) return "gap";
  return { ...state, position: { epoch: event.epoch, seq: event.seq }, value: event.value };
};

export const resumeFrom = <A>(state: SubscriptionState<A>): Resume | undefined => state.position;
