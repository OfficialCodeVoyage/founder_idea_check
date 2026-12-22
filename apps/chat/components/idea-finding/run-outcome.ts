import type { ReactNode } from "react";
import type { FailedRun, LastStart } from "@/lib/idea-finding/last-start";

/** How a start ended, for the founder who pressed or who waited. */
export type Outcome =
  | { kind: "none" }
  | { kind: "finished"; runId: string }
  | { kind: "failed"; market: string; failure: FailedRun }
  /** Said under the field. Its own arm, so that an older failure goes away. */
  | { kind: "invalid" }
  | { kind: "refused"; message: ReactNode }
  /** Refused, for as long as the run for `other` goes on. */
  | { kind: "busy"; market: string; other: string }
  /** The request broke. The run may go on without it. */
  | { kind: "lost"; market: string };

const NO_OUTCOME: Outcome = { kind: "none" };

/**
 * What this page was told when it pressed, and the id of the user's last start at
 * that moment. The server says which (`app/actions/idea-finding.ts`). When no
 * answer came, it is the last one the page knew of.
 */
export type Answer = { outcome: Outcome; asOf: string | null };

export const NO_ANSWER: Answer = { asOf: null, outcome: NO_OUTCOME };

function isSameMarket(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * PURE. What the page says above the results: its own answer, or what the server
 * has learnt since. THE NEWER OF THE TWO, because a run that was started somewhere
 * else may have failed and cost money, or have made an old failure out of date.
 *
 * Told apart by the ids the server gives its starts and never by time.
 */
export function outcomeToShow({
  answer: { asOf, outcome },
  isLoading,
  lastStart,
  watchedId,
}: {
  answer: Answer;
  /** The page is being read again, so `lastStart` is older than the answer. */
  isLoading: boolean;
  /** What the server knew when the page was read. */
  lastStart: LastStart | null;
  /** The start this page waited for without having made it. */
  watchedId: string | null;
}): Outcome {
  const isGoingOn = lastStart?.state.kind === "running";
  if (isLoading || (outcome.kind === "busy" && isGoingOn)) {
    return outcome;
  }
  // A busy answer is over with the run it was about.
  const hasAnswer = outcome.kind !== "none" && outcome.kind !== "busy";
  const isNews =
    lastStart !== null &&
    lastStart.id !== asOf &&
    // Without an answer there is no telling whether another market's start came
    // before or after this one, so only its own run counts as found again.
    (outcome.kind !== "lost" || isSameMarket(lastStart.market, outcome.market));
  if (hasAnswer && !isNews) {
    return outcome;
  }
  if (lastStart === null) {
    return NO_OUTCOME;
  }

  const { id, market, state } = lastStart;
  if (state.kind === "failed") {
    return { failure: state.failure, kind: "failed", market };
  }
  // Said once, to somebody who was waiting, and not on every later visit.
  const wasWaitedFor = id === watchedId || outcome.kind === "lost";
  return state.kind === "finished" && wasWaitedFor
    ? { kind: "finished", runId: state.runId }
    : NO_OUTCOME;
}
