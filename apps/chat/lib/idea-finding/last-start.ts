import type { IdeaFindingStep } from "./run";

/**
 * WHAT THIS SERVER KNOWS ABOUT A USER'S LAST START, for a page that did not start
 * it: one that was reloaded, or opened in another tab.
 *
 * A run is stored only when it ends well, so without this a founder who left the
 * page, as they are told they can, would come back to a run that failed and find
 * nothing about it, nor what it cost.
 *
 * In memory, like the one-run rule in `app/actions/idea-finding.ts::runOnce`: it
 * covers one server process, and a restart ends the run and forgets it here.
 */

export type FailedRun = {
  /** "save": the run finished and could not be stored. */
  step: IdeaFindingStep | "save";
  detail: string;
  spentCents: number;
};

export type LastStart = {
  /**
   * Given by the server to each start. What a page compares to know whether this
   * is the start it was answered about, a clock being no proof: the browser's may
   * differ from the server's, and a start can join one that was made earlier.
   */
  id: string;
  market: string;
  /** Milliseconds since 1970. */
  startedAt: number;
  state:
    | { kind: "running" }
    | { kind: "finished"; runId: string }
    | { kind: "failed"; failure: FailedRun };
};

declare global {
  /**
   * On `globalThis`, because the page and the server action that starts the run
   * may be bundled apart, and each would then have a map of its own.
   */
  var ideaFindingLastStarts: Map<string, LastStart> | undefined;
}

function lastStarts(): Map<string, LastStart> {
  globalThis.ideaFindingLastStarts ??= new Map();
  return globalThis.ideaFindingLastStarts;
}

export function noteLastStart(userId: string, start: LastStart) {
  lastStarts().set(userId, start);
}

export function forgetLastStart(userId: string) {
  lastStarts().delete(userId);
}

export function getLastStart(userId: string): LastStart | null {
  return lastStarts().get(userId) ?? null;
}
