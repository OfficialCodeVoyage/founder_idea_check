"use client";

import { type ReactNode, useEffect, useState } from "react";
import type { StartIdeaFindingRunResult } from "@/app/actions/idea-finding";
import { InternalLink } from "@/components/internal-link";
import type { FailedRun } from "@/lib/idea-finding/last-start";

/** What `RunForm` says while a run goes on, and when one does not end well. */

function elapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  return minutes === 0 ? `${seconds} s` : `${minutes} min ${seconds % 60} s`;
}

/** The one thing the app does know about a run: how long it has been going. */
function TimeSoFar({ since }: { since: number }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="tabular-nums">
      {now === null ? null : `${elapsed(now - since)} so far.`}
    </span>
  );
}

/**
 * NO STEPS AND NO BAR: the server answers once, at the end, so anything that moved
 * here would be made up.
 */
export function WaitingNotes({
  hasEarlierRun,
  isOwn,
  startedAt,
}: {
  hasEarlierRun: boolean;
  /** This page started it, and has not been reloaded since. */
  isOwn: boolean;
  startedAt: number;
}) {
  return (
    <div className="space-y-2 text-muted-foreground">
      <p>
        A run takes 2 to 5 minutes. <TimeSoFar since={startedAt} />
      </p>
      <p>
        IdeaGate reads recent posts and comments, an AI picks out the problems
        in them, and every quote is then checked word for word against its post.
        IdeaGate cannot tell how far along it is.
      </p>
      <p>
        {isOwn
          ? "You can leave this page or close it. The run goes on, and its result is stored and shown here. Only stopping the app ends it."
          : "It was started before this page was loaded. You do not have to start it again: this page looks every few seconds and shows the result when it is there."}
      </p>
      {hasEarlierRun ? (
        <p>Until it ends, the problems below are from the run before.</p>
      ) : null}
    </div>
  );
}

export function Refusal({ children }: { children: ReactNode }) {
  return (
    <p
      className="max-w-2xl rounded-md border border-destructive-edge bg-destructive-surface p-3 text-destructive-on-surface text-sm [overflow-wrap:anywhere]"
      role="alert"
    >
      {children}
    </p>
  );
}

/** Every refusal says what to do next, and only one thing. */
export function describeRefusal(
  result: Extract<
    StartIdeaFindingRunResult,
    { status: "disabled" | "not-ready" | "unauthorized" }
  >
): ReactNode {
  switch (result.status) {
    case "unauthorized":
      return (
        <>
          You are signed out, so nothing was run.{" "}
          <InternalLink className="underline underline-offset-4" href="/login">
            Sign in
          </InternalLink>{" "}
          and run it again.
        </>
      );
    case "disabled":
      return "Find a problem is switched off, so nothing was run. To switch it on, set ideaFinding to true in chat.config.ts and restart the app.";
    default:
      return `Nothing was run and nothing was spent. ${result.detail}`;
  }
}

/** For the two failures whose own sentence does not say what to do. */
const NEXT_STEP: Partial<Record<FailedRun["step"], string>> = {
  fetch: "Put that right or wait a few minutes, then run it again.",
  save: "Run it again. If that fails too, the app's log says why.",
};

/** The step's own sentence ends with this when a call failed. */
const SAYS_TRY_AGAIN = /\bTry again\b/;

export function FailureNotice({
  failure: { detail, spentCents, step },
  market,
}: {
  failure: FailedRun;
  market: string;
}) {
  const nextStep = SAYS_TRY_AGAIN.test(detail) ? null : NEXT_STEP[step];
  return (
    <div
      className="max-w-2xl space-y-1 rounded-md border border-destructive-edge bg-destructive-surface p-3 text-destructive-on-surface text-sm [overflow-wrap:anywhere]"
      role="alert"
    >
      <p className="font-medium">
        The run for “{market}” failed, and nothing was stored.
      </p>
      <p>
        {detail} {nextStep}
      </p>
      <p>
        {spentCents > 0
          ? `It still cost ${spentCents} US ${spentCents === 1 ? "cent" : "cents"}, for the calls it had made.`
          : "No cost was recorded for it."}
      </p>
    </div>
  );
}
