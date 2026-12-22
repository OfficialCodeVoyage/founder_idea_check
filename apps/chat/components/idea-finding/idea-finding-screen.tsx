import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ScreenHeader, ScreenSkeleton } from "@/components/screen-frame";
import { openSources } from "@/lib/idea-finding/harvest";
import { getLastStart } from "@/lib/idea-finding/last-start";
import { getRequestSession } from "@/lib/request-session";
import { currentDeployment } from "@/tools/platform/deep-research/deployment-mode";
import { DeleteRunButton } from "./delete-run-button";
import { readLatestRun } from "./latest-run";
import { OwnRunProvider } from "./own-run";
import { RunForm } from "./run-form";
import { RunResults } from "./run-results";

/**
 * "Find a problem", for a founder who knows a market and has no idea yet: type
 * the market, wait a few minutes, and see which problems people describe in
 * public posts, in their own words.
 *
 * NOTHING HERE IS EVIDENCE, and the screen says so above the results. A pick
 * starts a project whose gate starts from zero (ADR-0007).
 *
 * Same shape as `ForSaleScreen`: a static frame with the private half behind
 * Suspense.
 */
export function IdeaFindingScreen() {
  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <Suspense fallback={<ScreenSkeleton />}>
        <IdeaFindingContent />
      </Suspense>
    </div>
  );
}

const NAMES = new Intl.ListFormat("en-US", { type: "conjunction" });

/** Said before the run, because it decides what a run can find. */
function SourcesOff() {
  const { off, open } = openSources(currentDeployment());
  if (off.length === 0) {
    return null;
  }
  return (
    <div className="max-w-2xl rounded-md border bg-muted/60 p-3 text-sm">
      <p className="font-medium">
        {open.length > 0
          ? `A run will read ${NAMES.format(open.map(({ label }) => label))} only.`
          : "A run has nothing to read yet."}
      </p>
      {off.map(({ detail, sourceId }) => (
        <p className="mt-1 [overflow-wrap:anywhere]" key={sourceId}>
          {detail}
        </p>
      ))}
    </div>
  );
}

async function IdeaFindingContent() {
  const session = await getRequestSession();
  if (!session?.user) {
    redirect("/login");
  }
  const userId = session.user.id;

  // Read before the stored run: a run that ends between the two is then shown as
  // going on for one more look, and not as ended with nothing stored.
  const lastStart = getLastStart(userId);
  const latest = await readLatestRun({ userId });
  const run = latest.kind === "read" ? latest.run : null;

  return (
    <OwnRunProvider>
      <ScreenHeader title="Find a problem" />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <p className="max-w-2xl text-muted-foreground text-sm">
          No idea yet? Type a market you know, for example hotels. IdeaGate
          reads public posts from the last 12 months and ranks the problems
          people describe in them, with their own words and a link to each post.
        </p>
        <SourcesOff />
        <RunForm
          lastRun={run ? { id: run.id, shown: run.candidates.length } : null}
          lastStart={lastStart}
        />
        {run ? <RunResults run={run} /> : null}
        {latest.kind === "none" ? (
          <p className="text-muted-foreground text-sm">
            No results yet. What a run finds is kept here, with what it could
            and could not read.
          </p>
        ) : null}
        {latest.kind === "unreadable" ? (
          <div className="max-w-4xl space-y-3 border-t pt-4">
            <p className="max-w-2xl text-sm">
              Your last run was stored but can no longer be read, so its
              problems cannot be shown. Run the market again for new ones.
            </p>
            {/* The button's own padding, so that its text lines up. */}
            <div className="sm:-ms-2.5">
              <DeleteRunButton runId={latest.runId} />
            </div>
          </div>
        ) : null}
      </div>
    </OwnRunProvider>
  );
}
