import type {
  CheckedCommunity,
  IdeaFindingResult,
} from "@/lib/idea-finding/types";
import { cn } from "@/lib/utils";
import type { LaneReport } from "@/tools/platform/research-updates-schema";

/**
 * What a run read and what it could not, one line for each source and for each
 * community the AI proposed. Without it a thin ranking reads as "this market has
 * few problems" when it can mean "Reddit was not read".
 */

type Row = { name: string; state: string; tone: Tone; detail: string };

const TONE = {
  bad: "text-state-unmet",
  good: "text-state-met",
  plain: "text-muted-foreground",
} as const;

type Tone = keyof typeof TONE;

const COUNT = new Intl.NumberFormat("en-US");

function countPosts(count: number): string {
  return count === 1
    ? "1 post or comment came back."
    : `${COUNT.format(count)} posts and comments came back.`;
}

/** What `lib/idea-finding/harvest.ts::openSources` gives a source it never asked. */
const IS_OFF: ReadonlySet<string> = new Set(["disabled", "missing-credential"]);

function laneRow({ label, outcome }: LaneReport): Row {
  switch (outcome.kind) {
    case "returned":
      return {
        detail: countPosts(outcome.signals),
        name: label,
        state: "Read",
        tone: "good",
      };
    case "found-nothing":
      return {
        detail: "It answered, and had nothing for this market.",
        name: label,
        state: "Read",
        tone: "good",
      };
    case "refused":
      return IS_OFF.has(outcome.failureKind)
        ? { detail: outcome.detail, name: label, state: "Off", tone: "plain" }
        : { detail: outcome.detail, name: label, state: "Failed", tone: "bad" };
    default:
      return { detail: "", name: label, state: "Not asked", tone: "plain" };
  }
}

/** With a `note`, half of it was not read, and nothing is known about that half. */
function communityCount(signals: number, note: string | null): string {
  if (signals > 0) {
    return countPosts(signals);
  }
  return note
    ? "The part that was read had no post or comment from the last 12 months."
    : "It had no post or comment from the last 12 months.";
}

function communityRow({ name, outcome, subscribers }: CheckedCommunity): Row {
  const row = { name: `r/${name}` };
  switch (outcome.kind) {
    case "read":
      return {
        ...row,
        detail: [
          subscribers === null ? null : `${COUNT.format(subscribers)} members.`,
          communityCount(outcome.signals, outcome.note),
          outcome.note,
        ]
          .filter((part) => part !== null)
          .join(" "),
        state: outcome.note ? "In part" : "Read",
        tone: outcome.note ? "plain" : "good",
      };
    case "failed":
      return { ...row, detail: outcome.detail, state: "Failed", tone: "bad" };
    case "dropped":
      return {
        ...row,
        detail: outcome.detail,
        state: "Left out",
        tone: "plain",
      };
    case "unanswered":
      return {
        ...row,
        detail: outcome.detail,
        state: "Unchecked",
        tone: "plain",
      };
    default:
      return {
        ...row,
        detail: outcome.detail,
        state: "Not reached",
        tone: "plain",
      };
  }
}

function Rows({ rows }: { rows: readonly Row[] }) {
  return (
    <ul className="mt-2 divide-y rounded-md border">
      {rows.map(({ detail, name, state, tone }) => (
        <li
          className="grid @2xl:grid-cols-[14rem_5.5rem_minmax(0,1fr)] grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-0.5 px-3 py-2 text-sm"
          key={name}
        >
          <span className="font-medium [overflow-wrap:anywhere]">{name}</span>
          <span className={cn(TONE[tone])}>{state}</span>
          <span className="@2xl:col-span-1 col-span-2 text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
            {detail}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Both caps of a run in one sentence: see `IdeaFindingResult.leftOut`. */
function leftOutNote(count: number): string {
  const what =
    count === 1
      ? "1 post or comment came back and was not read"
      : `${COUNT.format(count)} posts and comments came back and were not read`;
  return `${what}, because a run reads only so many: the newest, and of those the closest to what it looks for.`;
}

export function ReadReport({ result }: { result: IdeaFindingResult }) {
  const { communities, gaps, lanes, leftOut, plan } = result;
  const missed = [...gaps, ...(leftOut > 0 ? [leftOutNote(leftOut)] : [])];

  return (
    <div className="space-y-6">
      <section aria-labelledby="sources-read">
        <h2 className="font-medium text-sm" id="sources-read">
          What was read
        </h2>
        {plan.painQueries.length > 0 ? (
          <p
            className="mt-1 text-muted-foreground text-xs [overflow-wrap:anywhere]"
            dir="auto"
          >
            An AI chose what to look for: {plan.painQueries.join("; ")}.
          </p>
        ) : null}
        <Rows rows={lanes.map(laneRow)} />
      </section>
      {communities.length > 0 ? (
        <section aria-labelledby="communities-read">
          <h2 className="font-medium text-sm" id="communities-read">
            Reddit communities
          </h2>
          <p className="mt-1 text-muted-foreground text-xs">
            An AI proposed these for your market. Only real ones with 1,000
            members or more are read.
          </p>
          <Rows rows={communities.map(communityRow)} />
        </section>
      ) : null}
      {missed.length > 0 ? (
        <section aria-labelledby="run-missed">
          <h2 className="font-medium text-sm" id="run-missed">
            What this run missed
          </h2>
          <ul className="mt-1 list-disc space-y-1 ps-5 text-sm">
            {missed.map((gap) => (
              <li className="[overflow-wrap:anywhere]" key={gap}>
                {gap}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
