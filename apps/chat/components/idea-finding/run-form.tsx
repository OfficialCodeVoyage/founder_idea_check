"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import {
  type StartIdeaFindingRunResult,
  startIdeaFindingRun,
} from "@/app/actions/idea-finding";
import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { FailedRun, LastStart } from "@/lib/idea-finding/last-start";
import { MAX_MARKET_CHARS } from "@/lib/idea-finding/types";
import {
  describeRefusal,
  FailureNotice,
  Refusal,
  WaitingNotes,
} from "./run-notices";

/** The server checks the rest (`app/actions/idea-finding.ts::MarketSchema`). */
const runFormSchema = z.object({
  market: z
    .string()
    .trim()
    .min(1, "Name a market, such as hotels or dental practices."),
});

type RunFormValues = z.infer<typeof runFormSchema>;

/** How often a page that did not start the run looks whether it has ended. */
const LOOK_EVERY_MS = 10_000;

type LastRun = { id: string; shown: number };

type Outcome =
  | { kind: "none" }
  | { kind: "finished"; runId: string }
  | { kind: "failed"; market: string; failure: FailedRun }
  /** Said under the field. Its own arm, so that an older failure goes away. */
  | { kind: "invalid" }
  | { kind: "refused"; message: ReactNode }
  /** Refused, for as long as the run for `other` goes on. */
  | { kind: "busy"; market: string; other: string }
  /** The request broke. The run may go on without it. */
  | { kind: "lost"; startedAt: number };

const NO_OUTCOME: Outcome = { kind: "none" };

function outcomeOf(
  result: Exclude<StartIdeaFindingRunResult, { status: "invalid" }>,
  market: string
): Outcome {
  switch (result.status) {
    case "finished":
      return { kind: "finished", runId: result.runId };
    case "failed":
      return { failure: result, kind: "failed", market };
    case "already-running":
      return { kind: "busy", market, other: result.market };
    default:
      return { kind: "refused", message: describeRefusal(result) };
  }
}

/**
 * PURE. What this page's own answer leaves open, filled in from what the server
 * knows: a run that was found again after a broken request, or that somebody
 * watched to its end without having started it.
 */
function withLastStart(
  outcome: Outcome,
  lastStart: LastStart | null,
  hasWatched: boolean
): Outcome {
  const isFoundAgain =
    outcome.kind === "lost" &&
    lastStart !== null &&
    lastStart.startedAt >= outcome.startedAt;
  if (lastStart === null || !(outcome.kind === "none" || isFoundAgain)) {
    return outcome;
  }
  const { market, state } = lastStart;
  if (state.kind === "failed") {
    return { failure: state.failure, kind: "failed", market };
  }
  // Said once, to somebody who was waiting, and not on every later visit.
  return state.kind === "finished" && (hasWatched || isFoundAgain)
    ? { kind: "finished", runId: state.runId }
    : NO_OUTCOME;
}

function describeFinished(
  runId: string,
  lastRun: LastRun | null,
  isLoading: boolean
): string {
  // The new problems arrive with the refreshed page. Until they do, the count at
  // hand is the old run's.
  if (isLoading) {
    return "Run finished. Loading the problems.";
  }
  if (lastRun?.id !== runId) {
    return "";
  }
  if (lastRun.shown === 0) {
    return "Run finished with no problem to show. The reason is below.";
  }
  return lastRun.shown === 1
    ? "Run finished. 1 problem is shown below."
    : `Run finished. ${lastRun.shown} problems are shown below.`;
}

function OutcomeNotice({ outcome }: { outcome: Outcome }) {
  switch (outcome.kind) {
    case "failed":
      return (
        <FailureNotice failure={outcome.failure} market={outcome.market} />
      );
    case "refused":
      return <Refusal>{outcome.message}</Refusal>;
    case "busy":
      return (
        <Refusal>
          Nothing was run for “{outcome.market}”: your run for “{outcome.other}”
          is still going on, and only one runs at a time. Run “{outcome.market}”
          when it has ended.
        </Refusal>
      );
    case "lost":
      return (
        <Refusal>
          The app did not answer. The run may still be going on, so reload this
          page before you run it again.
        </Refusal>
      );
    default:
      return null;
  }
}

/** Looks again every few seconds while a run goes on that this page did not start. */
function useLookAgain(isElsewhere: boolean): boolean {
  const router = useRouter();
  const [hasWatched, setHasWatched] = useState(false);
  useEffect(() => {
    if (!isElsewhere) {
      return;
    }
    const timer = setInterval(() => {
      setHasWatched(true);
      router.refresh();
    }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [isElsewhere, router]);
  return hasWatched;
}

/**
 * The market, and everything a run can answer.
 *
 * A RUN IS NOT STARTED IN A TRANSITION. React holds every other transition back
 * until an async one is over, and a click on a link is one, so for up to five
 * minutes the founder could not leave the page they are told they can leave.
 */
export function RunForm({
  lastRun,
  lastStart,
}: {
  lastRun: LastRun | null;
  /** What the server knows of the last start, also one this page did not make. */
  lastStart: LastStart | null;
}) {
  const router = useRouter();
  const [ownOutcome, setOwnOutcome] = useState(NO_OUTCOME);
  const [own, setOwn] = useState<{ market: string; startedAt: number } | null>(
    null
  );
  const [isLoading, startLoading] = useTransition();
  // A latch beside the state: validation is asynchronous, so two quick clicks
  // could both pass before `own` is set, and each run costs money.
  const runningRef = useRef(false);

  const isElsewhere = own === null && lastStart?.state.kind === "running";
  const hasWatched = useLookAgain(isElsewhere);
  const running = isElsewhere ? lastStart : own;
  // Once the other run is over, its end is what there is to say.
  const isBusyOver = ownOutcome.kind === "busy" && !(isElsewhere || isLoading);
  const outcome =
    own === null
      ? withLastStart(
          isBusyOver ? NO_OUTCOME : ownOutcome,
          lastStart,
          hasWatched
        )
      : NO_OUTCOME;

  const form = useForm<RunFormValues>({
    defaultValues: {
      market: lastStart?.state.kind === "failed" ? lastStart.market : "",
    },
    resolver: zodResolver(runFormSchema),
  });

  const run = async ({ market }: RunFormValues) => {
    if (runningRef.current) {
      return;
    }
    runningRef.current = true;
    const startedAt = Date.now();
    setOwnOutcome(NO_OUTCOME);
    setOwn({ market, startedAt });
    try {
      const result = await startIdeaFindingRun({ market });
      if (result.status === "invalid") {
        form.setError("market", { message: result.detail });
        setOwnOutcome({ kind: "invalid" });
      } else {
        setOwnOutcome(outcomeOf(result, market));
      }
    } catch {
      // This says nothing about the run on the server. The refresh below finds
      // it there, when the server still answers.
      setOwnOutcome({ kind: "lost", startedAt });
    }
    runningRef.current = false;
    setOwn(null);
    startLoading(() => router.refresh());
  };

  let status = "";
  if (running) {
    status = `Reading public posts about “${running.market}”.`;
  } else if (outcome.kind === "finished") {
    status = describeFinished(outcome.runId, lastRun, isLoading);
  }

  return (
    <Form {...form}>
      <form className="space-y-3" noValidate onSubmit={form.handleSubmit(run)}>
        <FormField
          control={form.control}
          name="market"
          render={({ field }) => (
            <FormItem className="max-w-2xl">
              <FormLabel>Market</FormLabel>
              <div className="flex flex-col gap-2 sm:flex-row">
                <FormControl>
                  <Input
                    {...field}
                    autoComplete="off"
                    dir="auto"
                    maxLength={MAX_MARKET_CHARS}
                    placeholder="For example hotels, or dental practices"
                  />
                </FormControl>
                <Button
                  className="sm:w-36"
                  disabled={running !== null}
                  type="submit"
                >
                  {running ? <Spinner /> : <Search className="size-4" />}
                  {running ? "Running" : "Find problems"}
                </Button>
              </div>
              <FormMessage />
              <FormDescription className="text-xs">
                A run takes 2 to 5 minutes and costs a few US cents on the API
                keys this app was set up with.
              </FormDescription>
            </FormItem>
          )}
        />

        <div
          className={
            running ? "max-w-2xl space-y-2 rounded-md border p-3 text-sm" : ""
          }
        >
          {/* Always in the page: a region hidden until it has text is one a
              screen reader may not announce. */}
          <output className="block text-sm [overflow-wrap:anywhere]">
            {status}
          </output>
          {running ? (
            <WaitingNotes
              hasEarlierRun={lastRun !== null}
              isOwn={own !== null}
              startedAt={running.startedAt}
            />
          ) : null}
        </div>
        <OutcomeNotice outcome={outcome} />
      </form>
    </Form>
  );
}
