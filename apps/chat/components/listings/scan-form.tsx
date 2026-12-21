"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { type Control, useForm } from "react-hook-form";
import { z } from "zod";
import {
  type ScanListingsResult,
  scanListings,
} from "@/app/actions/scan-listings";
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
import { Textarea } from "@/components/ui/textarea";
import { MAX_LISTING_SEARCH_CHARS } from "@/lib/listings/types";

/**
 * "50000" and "50,000", and never zero. Commas only where thousands go, so
 * "50,5" is refused instead of being read as 505.
 */
const WHOLE_DOLLARS = /^(?![0,]+$)(?:\d{1,12}|\d{1,3}(?:,\d{3}){1,3})$/;

/** Empty means no limit, which is `null` and never 0. */
function readLimit(typed: string): number | null {
  return typed === "" ? null : Number(typed.replaceAll(",", ""));
}

const dollarLimit = z
  .string()
  .trim()
  .refine(
    (typed) => typed === "" || WHOLE_DOLLARS.test(typed),
    "Use a whole dollar amount, such as 50000, or leave it empty."
  );

const scanFormSchema = z.object({
  text: z.string().trim().min(1, "Type an idea or a market to search for."),
  maxPrice: dollarLimit,
  minProfit: dollarLimit,
});

type ScanFormValues = z.infer<typeof scanFormSchema>;

/** What the form starts with. The founder can change all of it. */
export type ScanFormStart = {
  text: string;
  maxPriceUsd: number | null;
  minAnnualProfitUsd: number | null;
};

type Outcome =
  | { kind: "none" }
  /** `before` is the scan that was on screen when this one started. */
  | { kind: "scanned"; before: string | null }
  | { kind: "refused"; detail: string };

function toOutcome(result: ScanListingsResult, before: string | null): Outcome {
  switch (result.status) {
    case "scanned":
      return { before, kind: "scanned" };
    case "unauthorized":
      return {
        detail: "You are signed out. Sign in, then scan.",
        kind: "refused",
      };
    case "not-found":
      return { detail: "This project was not found.", kind: "refused" };
    default:
      return { detail: result.detail, kind: "refused" };
  }
}

function statusText({
  isScanning,
  lastScan,
  outcome,
}: {
  isScanning: boolean;
  lastScan: { id: string; shown: number } | null;
  outcome: Outcome;
}): string {
  if (isScanning) {
    const wait =
      "Searching the marketplaces. This usually takes under 20 seconds, or up to two minutes when Flippa is on.";
    return lastScan
      ? `${wait} Until it ends, the results below are from the scan before.`
      : wait;
  }
  if (outcome.kind !== "scanned") {
    return "";
  }
  // The new results arrive with the refreshed page. Until they do, the count at
  // hand is the old scan's, and announcing it would be wrong.
  if (!lastScan || lastScan.id === outcome.before) {
    return "Scan finished. Loading the results.";
  }
  if (lastScan.shown === 0) {
    return "Scan finished with nothing to show. The reason is below.";
  }
  return lastScan.shown === 1
    ? "Scan finished. 1 business is shown below."
    : `Scan finished. ${lastScan.shown} businesses are shown below.`;
}

export function ScanForm({
  lastScan,
  projectId,
  start,
  textHint,
}: {
  lastScan: { id: string; shown: number } | null;
  projectId: string | null;
  start: ScanFormStart;
  /** Said under the search box, when there is something to say about it. */
  textHint: string | null;
}) {
  const [outcome, setOutcome] = useState<Outcome>({ kind: "none" });
  const [isScanning, startTransition] = useTransition();
  // A latch beside the state: validation is asynchronous, so two quick clicks
  // could both pass before `isScanning` is true, and each scan costs money.
  const scanningRef = useRef(false);

  const form = useForm<ScanFormValues>({
    defaultValues: {
      maxPrice: start.maxPriceUsd?.toString() ?? "",
      minProfit: start.minAnnualProfitUsd?.toString() ?? "",
      text: start.text,
    },
    resolver: zodResolver(scanFormSchema),
  });

  const scan = (values: ScanFormValues) => {
    if (scanningRef.current) {
      return;
    }
    scanningRef.current = true;
    const before = lastScan?.id ?? null;
    setOutcome({ kind: "none" });
    startTransition(async () => {
      try {
        const result = await scanListings({
          maxPriceUsd: readLimit(values.maxPrice),
          minAnnualProfitUsd: readLimit(values.minProfit),
          projectId,
          text: values.text,
        });
        setOutcome(toOutcome(result, before));
      } catch {
        // The request broke, which says nothing about the scan on the server.
        setOutcome({
          detail:
            "The app did not answer. Reload this page before you scan again, because the scan may have finished.",
          kind: "refused",
        });
      } finally {
        scanningRef.current = false;
      }
    });
  };

  return (
    <Form {...form}>
      <form className="space-y-3" noValidate onSubmit={form.handleSubmit(scan)}>
        <FormField
          control={form.control}
          name="text"
          render={({ field }) => (
            <FormItem>
              <FormLabel>What to look for</FormLabel>
              <FormControl>
                <Textarea
                  {...field}
                  className="field-sizing-content max-h-60 min-h-20"
                  maxLength={MAX_LISTING_SEARCH_CHARS}
                  placeholder="An idea in a sentence or two, or a market, for example hotels"
                />
              </FormControl>
              {textHint ? (
                <FormDescription className="text-xs">
                  {textHint}
                </FormDescription>
              ) : null}
              <FormMessage />
            </FormItem>
          )}
        />

        <div className="flex flex-wrap items-start gap-3">
          <LimitField
            control={form.control}
            label="Highest price"
            name="maxPrice"
          />
          <LimitField
            control={form.control}
            label="Lowest yearly profit"
            name="minProfit"
          />
          {/* Level with the inputs, which sit under a label of this height. */}
          <Button
            className="w-full sm:mt-[1.375rem] sm:w-28"
            disabled={isScanning}
            type="submit"
          >
            {isScanning ? <Spinner /> : <Search className="size-4" />}
            {isScanning ? "Scanning" : "Scan"}
          </Button>
        </div>

        {/* Always in the page: a region hidden until it has text is one a screen
            reader may not announce. */}
        <output className="block text-muted-foreground text-sm">
          {statusText({ isScanning, lastScan, outcome })}
        </output>
        {outcome.kind === "refused" && !isScanning ? (
          <p
            className="rounded-md border border-destructive-edge bg-destructive-surface p-3 text-destructive-on-surface text-sm"
            role="alert"
          >
            {outcome.detail}
          </p>
        ) : null}
      </form>
    </Form>
  );
}

function LimitField({
  control,
  label,
  name,
}: {
  control: Control<ScanFormValues>;
  label: string;
  name: "maxPrice" | "minProfit";
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem className="min-w-0 flex-1 basis-36 sm:w-48 sm:flex-none">
          <FormLabel>{label}</FormLabel>
          <div className="relative">
            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground text-sm"
            >
              $
            </span>
            <FormControl>
              <Input
                {...field}
                autoComplete="off"
                className="pl-6 tabular-nums"
                inputMode="numeric"
                // The box already shows a dollar sign.
                onChange={(event) =>
                  field.onChange(event.target.value.replaceAll("$", ""))
                }
                placeholder="No limit"
              />
            </FormControl>
          </div>
          <FormMessage className="text-xs" />
        </FormItem>
      )}
    />
  );
}
