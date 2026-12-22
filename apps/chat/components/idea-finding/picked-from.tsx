import type { ReactNode } from "react";
import {
  getPickedCandidate,
  UnreadableIdeaFindingError,
} from "@/lib/db/idea-finding-queries";
import { QuoteList } from "./quote-list";

/**
 * "Where this came from", in a project that started from a pick: the public posts
 * behind its two suggestions.
 *
 * READ-ONLY, AND FOR THE FOUNDER'S EYES ONLY. The quotes stay with the run. They
 * are never copied into the project's facts and never reach the chat, the
 * extractor or the gate (ADR-0007).
 */

const RAN_ON = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  year: "numeric",
});

type Source =
  | { kind: "deleted" }
  | { kind: "unreadable" }
  | {
      kind: "read";
      picked: NonNullable<Awaited<ReturnType<typeof getPickedCandidate>>>;
    };

async function readSource(args: {
  projectId: string;
  userId: string;
}): Promise<Source> {
  try {
    const picked = await getPickedCandidate(args);
    return picked ? { kind: "read", picked } : { kind: "deleted" };
  } catch (error) {
    if (error instanceof UnreadableIdeaFindingError) {
      return { kind: "unreadable" };
    }
    throw error;
  }
}

function Note({ children }: { children: ReactNode }) {
  return (
    <section
      aria-labelledby="picked-from"
      className="mb-4 max-w-2xl rounded-md border p-3 text-sm"
    >
      <h2 className="font-medium" id="picked-from">
        Where this came from
      </h2>
      <p className="mt-1 text-muted-foreground">{children}</p>
    </section>
  );
}

/** Rendered only for a project with `Project.startedFromSuggestion`. */
export async function PickedFrom({
  projectId,
  userId,
}: {
  projectId: string;
  userId: string;
}) {
  const source = await readSource({ projectId, userId });
  if (source.kind === "deleted") {
    return (
      <Note>
        This project started from a problem that Find a problem suggested. The
        run behind it was deleted, and its quotes with it. The suggestion still
        does not count until you say it in your own words.
      </Note>
    );
  }
  if (source.kind === "unreadable") {
    return (
      <Note>
        This project started from a problem that Find a problem suggested. Its
        quotes are stored but can no longer be read. The suggestion still does
        not count until you say it in your own words.
      </Note>
    );
  }

  const { candidate, market, ranAt } = source.picked;
  return (
    <section
      aria-labelledby="picked-from"
      className="mb-4 max-w-2xl rounded-md border text-sm"
    >
      <details className="group">
        <summary className="cursor-pointer rounded-md p-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
          <h2 className="inline font-medium" id="picked-from">
            Where this came from
          </h2>
          <span className="block ps-4 text-muted-foreground [overflow-wrap:anywhere]">
            Problem {candidate.rank} of your run on “{market}”,{" "}
            {RAN_ON.format(ranAt)}, with {candidate.quotes.length} public quotes
          </span>
        </summary>
        <div className="space-y-3 border-t p-3">
          <p className="text-muted-foreground">
            The problem and the target user were suggested from these posts.
            They are not evidence. Only you see them here: the assistant, your
            facts and the gate do not.
          </p>
          <QuoteList quotes={candidate.quotes} />
        </div>
      </details>
    </section>
  );
}
