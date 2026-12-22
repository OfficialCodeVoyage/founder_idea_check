import type { GateOutcome } from "@/lib/signals/provider";
import { describeUnknownSourceIds } from "@/lib/signals/providers";
import type {
  DeploymentMode,
  ProviderDescriptor,
  SignalFailure,
} from "@/lib/signals/types";

/**
 * THE SENTENCES A FOUNDER READS ABOUT WHAT WAS NOT READ. PURE.
 *
 * The twin of `lib/listings/lane-notes.ts`. A reason that comes from the sidecar
 * is already written for a person and is passed on as it is.
 */

/**
 * PURE. Why the gate refused a source, as the thing to do about it. Asked only
 * after `lib/signals/provider.ts::decideProviderGate` said no; the form of the
 * screen may show it before a run.
 */
export function sourceOffNote({
  descriptor,
  refusal,
  mode,
  unknownSourceIds,
}: {
  descriptor: ProviderDescriptor;
  refusal: Extract<GateOutcome, { allowed: false }>;
  mode: DeploymentMode;
  /** Names in `RESEARCH_ENABLED_SOURCES` that are no source. */
  unknownSourceIds: readonly string[];
}): string {
  if (mode.hosted) {
    return `${descriptor.label} is switched off on this site.`;
  }
  if (mode.operatorEnabled.includes(descriptor.id)) {
    return refusal.reason;
  }
  // The variable REPLACES the default list, so naming one source alone would
  // switch the others off. The whole line is given, ready to paste.
  const line = `RESEARCH_ENABLED_SOURCES=${[...mode.operatorEnabled, descriptor.id].join(",")}`;
  return `${descriptor.label} is switched off. To search it, put ${line} in .env.local and restart the app and the research sidecar.${describeUnknownSourceIds(unknownSourceIds, { also: true })}`;
}

/** Why the reads of a lane that were not made were not made. */
export const OUT_OF_TIME = "the time for reading ran out first";
export const LANE_GAVE_UP = "the source refused or failed the reads before it";
export const OVER_THE_CAP = "a run reads the first few of the list";

const LAST_FULL_STOP = /\.\s*$/;

/** PURE. The sidecar gives half a sentence, and a community needs a whole one. */
export function droppedNote(name: string, reason: string | null): string {
  return `r/${name} was not read: ${(reason ?? "it is not worth reading").replace(LAST_FULL_STOP, "")}.`;
}

export function unansweredNote(name: string, reason: string | null): string {
  return `The Reddit archive did not say whether r/${name} is a real community, so it was not read${reason ? ` (${reason.replace(LAST_FULL_STOP, "")})` : ""}.`;
}

/**
 * PURE. Why the archive was not read when it had no answer about `reasons.length`
 * of the communities and the others are not worth reading. In the words the names
 * came back with, each once: one that repeats another inside a longer sentence
 * ("not asked, after this: ...") adds nothing.
 */
export function noAnswerWhy(
  named: number,
  reasons: readonly (string | null)[]
): string {
  const given = [
    ...new Set(
      reasons.flatMap((reason) =>
        reason ? [reason.replace(LAST_FULL_STOP, "")] : []
      )
    ),
  ];
  const own = given.filter(
    (reason) =>
      !given.some((other) => other !== reason && reason.includes(other))
  );
  const why = own.length > 0 ? ` (${own.join("; ")})` : "";
  const dropped = named - reasons.length;
  if (dropped > 0) {
    return `it did not say whether ${reasons.length} of the ${named} communities the AI named can be read${why}, and the other ${dropped} ${dropped === 1 ? "is" : "are"} not worth reading`;
  }
  return `it did not say whether the ${named === 1 ? "community" : `${named} communities`} the AI named can be read${why}`;
}

export function notReachedNote(what: string, why: string): string {
  return `${what} not reached: ${why}.`;
}

/** PURE. For a source that was open and was not read, or only in part. */
export function notReadFailure(
  descriptor: ProviderDescriptor,
  why: string,
  { inPart = false }: { inPart?: boolean } = {}
): SignalFailure {
  return {
    detail: `${descriptor.label} was ${inPart ? "read only in part" : "not read"}: ${why}. This is not a finding that there is nothing there.`,
    kind: "unavailable",
    sourceId: descriptor.id,
  };
}
