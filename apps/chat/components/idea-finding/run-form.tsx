"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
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
import type { LastStart } from "@/lib/idea-finding/last-start";
import { MAX_MARKET_CHARS } from "@/lib/idea-finding/types";
import { useOwnRun } from "./own-run";
import {
  describeRefusal,
  FailureNotice,
  Refusal,
  WaitingNotes,
} from "./run-notices";
import {
  type Answer,
  NO_ANSWER,
  type Outcome,
  outcomeToShow,
} from "./run-outcome";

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

/** `known`, the last start this page knew of, stands in where an answer names none. */
function answerOf(
  result: StartIdeaFindingRunResult,
  market: string,
  known: string | null
): Answer {
  const asOf = "lastStartId" in result ? result.lastStartId : known;
  switch (result.status) {
    case "finished":
      return { asOf, outcome: { kind: "finished", runId: result.runId } };
    case "failed":
      return { asOf, outcome: { failure: result, kind: "failed", market } };
    case "invalid":
      return { asOf, outcome: { kind: "invalid" } };
    case "already-running":
      return { asOf, outcome: { kind: "busy", market, other: result.market } };
    default:
      return {
        asOf,
        outcome: { kind: "refused", message: describeRefusal(result) },
      };
  }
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

/**
 * Looks again every few seconds while a run goes on that this page did not start.
 * Answers with the id of the last one it looked at.
 */
function useLookAgain(runningId: string | null): string | null {
  const router = useRouter();
  const [watchedId, setWatchedId] = useState<string | null>(null);
  useEffect(() => {
    if (runningId === null) {
      return;
    }
    const timer = setInterval(() => {
      setWatchedId(runningId);
      router.refresh();
    }, LOOK_EVERY_MS);
    return () => clearInterval(timer);
  }, [router, runningId]);
  return watchedId;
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
  const [answer, setAnswer] = useState(NO_ANSWER);
  const { own, setOwn } = useOwnRun();
  const [isLoading, startLoading] = useTransition();
  // A latch beside the state: validation is asynchronous, so two quick clicks
  // could both pass before `own` is set, and each run costs money.
  const runningRef = useRef(false);

  const elsewhere =
    own === null && lastStart?.state.kind === "running" ? lastStart : null;
  const watchedId = useLookAgain(elsewhere?.id ?? null);
  const running = own ?? elsewhere;
  const outcome =
    own === null
      ? outcomeToShow({ answer, isLoading, lastStart, watchedId })
      : NO_ANSWER.outcome;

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
    const known = lastStart?.id ?? null;
    setAnswer(NO_ANSWER);
    setOwn({ market, startedAt: Date.now() });
    try {
      const result = await startIdeaFindingRun({ market });
      if (result.status === "invalid") {
        form.setError("market", { message: result.detail });
      }
      setAnswer(answerOf(result, market, known));
    } catch {
      // This says nothing about the run on the server. The refresh below finds
      // it there, when the server still answers.
      setAnswer({ asOf: known, outcome: { kind: "lost", market } });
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
