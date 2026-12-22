import { norm } from "@/lib/utils/norm";

/**
 * MESSAGES A FOUNDER SENDS WITH ONE CLICK AND DID NOT WRITE.
 *
 * They are stored as user messages, like everything the founder types. Some hold a
 * model's words: a follow-up question is written from the last two messages, and
 * the request to finish a document quotes its last line. In a project that started
 * from a suggestion only the founder's own words may state it (ADR-0007), so
 * `lib/phases/runtime.ts::toTranscript` marks these and
 * `lib/phases/founder-words.ts::founderWordsFor` does not listen to them.
 *
 * EVERY WORDING STANDS HERE, and its button reads it from here, so that the two
 * cannot drift apart. A message already stored under an older wording is no longer
 * known as clicked. A new button that sends a text of ours adds it to this file.
 * The text of the idea box is not here: the founder can write around it
 * (`lib/idea-finding/pick-text.ts`).
 *
 * Pure: no model, no DB, no React.
 */

/** The toolbars of an open document. */
export const ARTIFACT_REQUESTS = {
  addComments: "Add comments to the code snippet for understanding",
  addLogs: "Add logs to the code snippet for debugging",
  analyzeData:
    "Can you please analyze and visualize the data by creating a new code artifact in python?",
  cleanData: "Can you please format and clean the data?",
  polishText:
    "Please add final polish and check for grammar, add section titles for better structure, and ensure everything reads smoothly.",
} as const;

/** How a request with something of its own in the middle begins and ends. */
type Frame = readonly [start: string, end: string];

const PLAN: Frame = [
  'Help me plan how to get real evidence for "',
  '": who to talk to, what to ask, and what result would count.',
];
const CONTINUE: Frame = [
  "Continue the document",
  "”. Resume from that point — do not restart and do not repeat what is already written.",
];
const START_AGAIN: Frame = [
  "The previous attempt at ",
  " was cut off before anything usable arrived. Please do it again from the beginning.",
];

/**
 * The gate card's "Plan how to find out". It asks the assistant for help and
 * asserts nothing, so it is a fixed request and carries no `targetCriterionId`: an
 * "Answering: ..." label on it would claim the founder had answered the criterion.
 */
export function planRequestText(criterionTitle: string): string {
  return PLAN.join(criterionTitle);
}

/** "Continue" on a document whose stream stopped with part of it saved. */
export function continueDocumentText({
  title,
  stoppedAfter,
}: {
  title: string | null;
  stoppedAfter: string;
}): string {
  const named = title ? ` of “${title}”` : "";
  return CONTINUE.join(
    `${named} from exactly where it stopped. The last line that arrived was: “${stoppedAfter}`
  );
}

/** The same button when nothing was saved. `what`: "writing a document". */
export function startAgainText(what: string): string {
  return START_AGAIN.join(what);
}

const FIXED: ReadonlySet<string> = new Set(
  Object.values(ARTIFACT_REQUESTS).map(norm)
);
const FRAMES = [PLAN, CONTINUE, START_AGAIN].map(
  ([start, end]) => [norm(start), norm(end)] as const
);

/**
 * A follow-up question can be clicked while it is still being written, and the
 * message then holds only its beginning. Shorter than this it is no evidence of a
 * click: "Night auditors" is an answer.
 */
const MIN_BEGINNING_WORDS = 4;

/**
 * PURE. Whether a user message came from a button and not from the keyboard.
 * `followUps` are the questions the app offered in the same chat.
 *
 * A founder who types one of these word for word is taken for a click too. They
 * lose nothing but that sentence: they are asked again.
 */
export function isClickedMessage(
  text: string,
  followUps: readonly string[]
): boolean {
  const sent = norm(text);
  if (
    FIXED.has(sent) ||
    FRAMES.some(([start, end]) => sent.startsWith(start) && sent.endsWith(end))
  ) {
    return true;
  }
  const isBeginning = sent.split(" ").length >= MIN_BEGINNING_WORDS;
  return followUps.some((question) => {
    const offered = norm(question);
    return offered === sent || (isBeginning && offered.startsWith(sent));
  });
}
