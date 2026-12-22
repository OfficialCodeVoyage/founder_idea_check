import { InternalLink } from "@/components/internal-link";
import type { StoredProblemCandidate } from "@/lib/db/idea-finding-queries";
import { scoreBand } from "@/lib/idea-finding/score";
import {
  RUBRIC_DIMENSIONS,
  type RubricDimension,
} from "@/lib/idea-finding/types";
import { pickedProjectName } from "@/lib/idea-name";
import { cn } from "@/lib/utils";
import { PickProblemButton } from "./pick-problem-button";
import { QuoteList } from "./quote-list";

/** The rest wait behind a line that says how many there are. */
const QUOTES_SHOWN = 3;
const MAX_LEVEL = 5;
const MAX_SCORE = MAX_LEVEL ** RUBRIC_DIMENSIONS.length;

/**
 * About the signal and never about the idea. No colour either: in this app green
 * and red say what a gate decided, and no gate has looked at this.
 */
const BAND: Record<ReturnType<typeof scoreBand>, string> = {
  promising: "Promising signal",
  strong: "Strong signal",
  weak: "Weak signal",
};

const DIMENSION: Record<RubricDimension, string> = {
  frequency: "How often",
  intensity: "How painful",
  workarounds: "Workarounds",
  wtp: "Talk of paying",
};

/** The marks of the idea box's phase track: so many of so many. */
function Level({ level }: { level: number }) {
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden className="flex gap-1">
        {Array.from({ length: MAX_LEVEL }, (_, index) => index + 1).map(
          (mark) => (
            <span
              className={cn(
                "h-1.5 w-2.5 rounded-full",
                mark <= level ? "bg-foreground/70" : "bg-muted-foreground/25"
              )}
              key={mark}
            />
          )
        )}
      </span>
      <span className="tabular-nums">
        {level}
        <span className="sr-only"> of {MAX_LEVEL}</span>
      </span>
    </span>
  );
}

function PublicSignalScore({
  candidate,
}: {
  candidate: StoredProblemCandidate;
}) {
  return (
    <div>
      <p className="text-muted-foreground text-xs">Public-signal score</p>
      <p className="mt-0.5 flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="tabular-nums">
          <span className="font-medium text-base">{candidate.rubricScore}</span>{" "}
          of {MAX_SCORE}
        </span>
        <span>{BAND[scoreBand(candidate.rubricScore)]}</span>
      </p>
      <dl className="mt-2 grid @3xl:grid-cols-1 @lg:grid-cols-2 gap-x-8 gap-y-1 text-xs">
        {RUBRIC_DIMENSIONS.map((dimension) => (
          <div
            className="flex items-center justify-between gap-3"
            key={dimension}
          >
            <dt className="text-muted-foreground">{DIMENSION[dimension]}</dt>
            <dd>
              <Level level={candidate[dimension]} />
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

function PickOrOpen({
  candidate,
  market,
}: {
  candidate: StoredProblemCandidate;
  market: string;
}) {
  if (!candidate.pickedProjectId) {
    return (
      <PickProblemButton
        candidateId={candidate.id}
        projectName={pickedProjectName({ market, rank: candidate.rank })}
        statement={candidate.problemStatement}
      />
    );
  }
  return (
    <p className="text-sm">
      You picked this one.{" "}
      <InternalLink
        className="rounded-sm underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
        href={`/project/${candidate.pickedProjectId}`}
      >
        Open its project
      </InternalLink>
    </p>
  );
}

/**
 * One ranked problem: what an AI made of the posts, the score that code worked
 * out, and the posts' own words to hold both against.
 *
 * In a wide container the score stands in a column of its own, so the scores of the
 * cards line up. In a narrow one it comes between the statement and the quotes.
 * The button comes last at any width, when the quotes have been read.
 *
 * The statement and the target user are a model's, written from strangers' posts.
 * Plain text, like the quotes.
 */
export function ProblemCard({
  candidate,
  market,
}: {
  candidate: StoredProblemCandidate;
  market: string;
}) {
  const { distinctCommunities, distinctThreads, quotes } = candidate;
  const shown = quotes.slice(0, QUOTES_SHOWN);
  const folded = quotes.slice(QUOTES_SHOWN);

  return (
    <li className="relative grid @3xl:grid-cols-[minmax(0,1fr)_13rem] gap-x-8 gap-y-4 px-3 py-4">
      <div className="flex min-w-0 gap-3">
        <span className="w-5 shrink-0 text-right font-medium text-base text-muted-foreground tabular-nums">
          <span className="sr-only">Problem </span>
          {candidate.rank}
        </span>
        <div className="min-w-0 max-w-prose">
          <h3
            className="font-medium text-base leading-snug [overflow-wrap:anywhere]"
            dir="auto"
          >
            {candidate.problemStatement}
          </h3>
          <p className="mt-1.5 text-sm [overflow-wrap:anywhere]" dir="auto">
            <span className="text-muted-foreground">Who has it: </span>
            {candidate.targetUser}
          </p>
          <p className="mt-1.5 text-muted-foreground text-xs">
            Quoted from{" "}
            {counted(distinctThreads, "conversation", "conversations")} in{" "}
            {counted(distinctCommunities, "community", "communities")}
          </p>
        </div>
      </div>

      <div className="@3xl:col-start-2 @3xl:row-span-2 @3xl:row-start-1 @3xl:ps-0 ps-8">
        <PublicSignalScore candidate={candidate} />
      </div>

      <div className="min-w-0 max-w-prose space-y-3 ps-8">
        <QuoteList quotes={shown} />
        {folded.length > 0 ? (
          <details className="group space-y-3">
            <summary className="w-fit cursor-pointer rounded-sm text-sm underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50">
              <span className="group-open:hidden">Show</span>
              <span className="hidden group-open:inline">Hide</span>{" "}
              {counted(folded.length, "more quote", "more quotes")}
            </summary>
            <QuoteList quotes={folded} />
          </details>
        ) : null}
        <PickOrOpen candidate={candidate} market={market} />
      </div>
    </li>
  );
}
