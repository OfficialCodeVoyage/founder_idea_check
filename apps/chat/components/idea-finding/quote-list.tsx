import { ExternalLink } from "lucide-react";
import type { VerifiedQuote } from "@/lib/idea-finding/types";

/**
 * Word-for-word public quotes, each with where it stands, when it was written and
 * a link to it.
 *
 * EVERY WORD IS A STRANGER'S, and is rendered as plain text: no HTML, no Markdown
 * and no links made out of it. The one link goes to the stored `url`, which is a
 * web address because `PublicTextSchema` refuses any other when the run is read.
 */

/** An AI's reading of the post, which `RunResults` says once for all of them. */
const WRITTEN_BY: Record<VerifiedQuote["speaker"], string> = {
  customer: "By a customer",
  unclear: "Writer unclear",
  vendor: "By a seller",
  "works-in-market": "By someone in this market",
};

const WRITTEN_ON = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  // The day the source gives. In another zone it can be the day before.
  timeZone: "UTC",
  year: "numeric",
});

function QuoteDate({ publishedAt }: { publishedAt: string | null }) {
  const date = publishedAt ? new Date(publishedAt) : null;
  return date && !Number.isNaN(date.getTime()) ? (
    <time dateTime={date.toISOString()}>{WRITTEN_ON.format(date)}</time>
  ) : (
    <span>Date not stated</span>
  );
}

const WORDS_IN_A_LINK = 8;

/** Enough to tell the links apart, for a reader that has just read the quote. */
function firstWords(text: string): string {
  const words = text.split(" ");
  return words.length > WORDS_IN_A_LINK
    ? `${words.slice(0, WORDS_IN_A_LINK).join(" ")}…`
    : text;
}

export function QuoteList({ quotes }: { quotes: readonly VerifiedQuote[] }) {
  return (
    <ul className="space-y-3">
      {quotes.map((quote) => (
        // `relative` holds the screen-reader-only label inside the scroller.
        <li className="relative" key={`${quote.url} ${quote.text}`}>
          <blockquote
            className="border-s-2 ps-3 text-sm [overflow-wrap:anywhere]"
            dir="auto"
          >
            “{quote.text}”
          </blockquote>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 ps-3.5 text-muted-foreground text-xs">
            <span className="[overflow-wrap:anywhere]">
              {quote.community ? `Reddit, r/${quote.community}` : "Hacker News"}
            </span>
            <span>{WRITTEN_BY[quote.speaker]}</span>
            <QuoteDate publishedAt={quote.publishedAt} />
            <a
              className="inline-flex items-center gap-1 rounded-sm text-foreground underline underline-offset-4 outline-none hover:text-primary focus-visible:ring-[3px] focus-visible:ring-ring/50"
              href={quote.url}
              rel="noopener noreferrer nofollow"
              target="_blank"
            >
              Open the post
              <ExternalLink aria-hidden className="size-3" />
              <span className="sr-only">
                {" "}
                (new tab): {firstWords(quote.text)}
              </span>
            </a>
          </p>
        </li>
      ))}
    </ul>
  );
}
