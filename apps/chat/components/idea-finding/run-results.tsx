import type { StoredIdeaFindingRun } from "@/lib/db/idea-finding-queries";
import { DeleteRunButton } from "./delete-run-button";
import { ProblemCard } from "./problem-card";
import { ReadReport } from "./read-report";

/** Formatted on the server, so it names the zone: it may not be the reader's. */
const RAN_AT = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  month: "short",
  timeZoneName: "short",
  year: "numeric",
});

function headingFor(count: number): string {
  if (count === 0) {
    return "No problem to show for";
  }
  return count === 1 ? "1 problem in" : `${count} problems in`;
}

/** Above the cards, so that it is read before any of them. */
function NotEvidence() {
  return (
    <div className="space-y-1 rounded-md border border-notice-edge bg-notice-surface p-3 text-notice-on-surface text-sm">
      <p className="font-medium">
        These are signals from public posts, not evidence.
      </p>
      <p>
        A few people wrote about these problems online. That does not show how
        many have them, or that anyone would pay you to solve one. If you pick a
        problem, its test starts from zero: the gate counts nothing on this
        page, only what you say and find out yourself.
      </p>
    </div>
  );
}

/**
 * A stored run, whole: the ranked problems, and what they rest on. Drawn from the
 * database and never from the form, so it stays on screen, under its own market
 * and date, while the next one runs.
 */
export function RunResults({ run }: { run: StoredIdeaFindingRun }) {
  const { candidates, createdAt, market, result, spentCents } = run;

  return (
    // As wide as a card needs, so that a score stands beside its problem and not
    // at the far end of the window.
    <div className="@container max-w-4xl space-y-6 border-t pt-4">
      <section aria-labelledby="run-results" className="space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 space-y-1">
            <h2
              className="font-medium text-base [overflow-wrap:anywhere]"
              id="run-results"
            >
              {headingFor(candidates.length)} “{market}”
            </h2>
            <p className="flex flex-wrap gap-x-3 text-muted-foreground text-xs">
              <span>
                Run{" "}
                <time dateTime={createdAt.toISOString()}>
                  {RAN_AT.format(createdAt)}
                </time>
              </span>
              <span>
                It cost {spentCents} US {spentCents === 1 ? "cent" : "cents"}
              </span>
            </p>
          </div>
          <DeleteRunButton runId={run.id} />
        </div>

        {result.thinReason ? (
          <p className="text-sm [overflow-wrap:anywhere]">
            {result.thinReason}
          </p>
        ) : null}

        {candidates.length > 0 ? (
          <>
            <NotEvidence />
            <p className="text-muted-foreground text-xs">
              The public-signal score multiplies four marks from 1 to 5: how
              often the problem comes up for people, how painful it is, how far
              they go to work around it, and what they say about paying. A 1 can
              also mean that fewer than two conversations said anything about
              it. An AI wrote each problem from the quotes under it, gave the
              marks for each quote and judged who wrote it.
            </p>
            <ol className="divide-y rounded-md border">
              {candidates.map((candidate) => (
                <ProblemCard
                  candidate={candidate}
                  key={candidate.id}
                  market={market}
                />
              ))}
            </ol>
          </>
        ) : null}
      </section>

      <ReadReport result={result} />
    </div>
  );
}
