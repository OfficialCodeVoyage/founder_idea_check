import type { DemandSignal } from "@/lib/signals/types";
import { norm } from "@/lib/utils/norm";
import {
  MAX_QUOTE_CHARS,
  MIN_QUOTE_CHARS,
  PublicTextSchema,
  type QuotedSignal,
  type VerifiedQuote,
} from "./types";

/**
 * IS THIS REALLY THERE, AND WHAT DID ITS AUTHOR SAY AROUND IT? A model cites a
 * reference number and some words, never a url. Code decides whether the number
 * names a signal it was given and whether the words stand in what that signal's
 * author wrote, and takes everything else about the quote from the signal.
 *
 * THE FOUNDER ALWAYS SEES THE WHOLE SENTENCE. The quote is not the cited words
 * but the sentences they stand in, as the source has them: "need a better tool"
 * is shown as "We do not need a better tool.", and "5 hours" as part of "3–5
 * hours". Where a sentence ends is decided by `sentenceStarts`, which joins when
 * it cannot be sure. A quote that fails is DROPPED, never repaired or cut. Pure.
 */

/** One signal as this run fetched it, with what only the caller knows of it. */
export type RunSignal = {
  signal: Pick<
    DemandSignal,
    "publishedAt" | "snippet" | "sourceId" | "title" | "url"
  > & { threadId?: string };
  /** A signal does not say. `post` covers a Hacker News story. */
  kind: QuotedSignal["kind"];
  /** The subreddit it was read in, without "r/". Null on Hacker News. */
  community: string | null;
};

/** A snippet of this many characters is taken to have been cut off. */
const SNIPPET_CUT_CHARS = 500;
/**
 * Stands, character for character, for what is not the author's to quote. It
 * counts as a space to `\s` and `trim`, and a quote that would hold one is
 * refused.
 */
const HOLE = "\u2029";
/** A line that quotes somebody else. A spoiler (">!text!<") is the author's. */
const QUOTED_LINE = /^[^\S\n]*>(?!!.*!<).*$/gm;
/** A title of this shape stands for one that was taken down. */
const PLACEHOLDER_TITLE = /^Post in r\/\w+$/i;
/** A link with its label, and a bare address: nobody's own words. */
const LINKS =
  /!?\[[^\]]*\]\([^)]*\)|<(?:https?:|www\.)[^>\s]*>|(?:https?:\/\/|www\.)\S+/giu;
const ENTITIES = /&(?:#x?[\da-f]+|[a-z]+);/giu;
/** This many words or fewer beside a link, on its line, only label it. */
const LABEL_WORDS = 3;
/** A title that visibly goes on into the text. */
const TRAILS_OFF = /(?:[:：;,\-–—…]|\.\.)[\s*_~]*$/u;
const ENDS_ITSELF = /[.!?。！？]["'”’)\]*_~]*\s*$/u;
const STARTS_MIDWAY = /^\s*(?:\.\.|…)/u;
const STARTS_LOWER = /^\s*\p{Ll}/u;
const CAPITAL = /\p{Lu}/u;

/** What could end a sentence, with what closes behind it and the space after. */
const SENTENCE_END =
  /(?<stop>[.!?…]+)(?<tail>["'”’»)\]}*_~<]*)\s+|(?<wide>[。！？]+)(?<wideTail>["'”’»)\]}」』】）]*)\s*/gu;
const BRACKET_TAIL = /[)\]}」』】）<]/u;
const QUOTE_TAIL = /["'”’»]/u;
const PAUSE = /…|\.\./u;
/** Marks that may stand in front of a sentence's first letter. */
const OPENERS = /^["'“‘«([{「『【（*_~]+/u;
const NEW_SENTENCE = /^[\p{Lu}\p{Lt}\p{Lo}]/u;
const ANY_LETTER = /^\p{L}/u;
/** The first word of the text, of each line and after each end mark. */
const FIRST_WORDS =
  /(?:^|\n|[.!?…]["'”’)\]]*\s)[^\p{L}\p{N}\n]*(?<word>\p{L}[\p{L}'’]*)/gu;
const PRONOUN_I = /^I(?:['’]\p{L}+)?$/u;
const CAPITAL_FIRST = /^[\p{Lu}\p{Lt}]/u;

const LAST_WORD = /[\p{L}\p{M}\p{N}'’-]+$/u;
/** A number that counts an item: at the start of a line or after a mark. */
const LIST_NUMBER = /(?:^|\n|[:;.!?(])[^\S\n]*\d{1,3}$/u;
const ENDS_IN_SPACE = /\s$/u;
const MARKS = /\p{M}/gu;
const ONE_LETTER = /^\p{L}$/u;
/** A capitalised word after another on its line, which may be a name. */
const NAME_BEFORE = /[\p{L}\p{N},][^\S\n]+\p{Lu}[\p{L}\p{M}\p{N}'’-]*$/u;
/** Nothing but one word since the last end mark. */
const ONE_WORD = /(?:^|[.!?…]["'”’)\]]*\s)[^\p{L}\p{N}]*[\p{L}\p{M}'’-]+$/u;
/** A capitalised word of two or three letters: "Co", "St", "Inc". */
const SHORT_NAME = /^\p{Lu}\p{Ll}{1,2}$/u;
const LATIN_WORD = /^\p{Script=Latin}\p{Ll}+$/u;
const VOWEL = /[aeiouy]/i;
/** Abbreviations the shape of the word does not give away, in any case. */
const ABBREVIATIONS: ReadonlySet<string> = new Set(
  (
    "acct amt appt approx apr assn assoc aug ave avg bros capt cf co col corp " +
    "dec dept dist div dr est etc excl ext feb fig fri gen gmbh gov hon inc " +
    "incl int intl jan jr jul jun llc llp ltd mar max mgmt mgr min mins misc " +
    "mo mon mos mr mrs ms mt no nos nov oct plc pres prof qty ref rep rev " +
    "sec sen sep sept sgt sq sr st ste tel thu thur thurs tue tues univ viz " +
    "vol vs wk wks yr yrs"
  ).split(" ")
);

/** A line of a list. */
const LIST_ITEM =
  /^[^\S\n]*(?:[-*+•·‣◦▪–—✅❌✔✖☑➡→▶]️?|\d{1,3}[.)]|[a-z][.)]|[A-Z]\)|\(\w{1,3}\))[^\S\n]+\S/u;
/** A line that announces what follows it. */
const ANNOUNCES = /[:：][\s*_~)\]"'”’]*$/u;
const INDENTED = /^\s/u;

/** Each closing mark, by the mark that opens it. */
const PAIRS: Readonly<Record<string, string>> = {
  "(": ")",
  "[": "]",
  "{": "}",
  "“": "”",
  "‘": "’",
  "«": "»",
  "「": "」",
  "『": "』",
  "【": "】",
  "（": "）",
};
const CLOSERS: ReadonlySet<string> = new Set(Object.values(PAIRS));
const LETTER = /\p{L}/u;
const WORD_CHAR = /[\p{L}\p{N}]/u;
const DOUBLE_QUOTE = /"/g;

// A named locale, so the same text splits the same way on every machine.
const WORD_SEGMENTS = new Intl.Segmenter("en", { granularity: "word" });
/** Where a word also starts or ends, inside "night.The" or "_the". */
const STOP_EDGE = /(?<=[._])(?=\p{L})|(?<=\p{L})(?=[._])/gu;

type Span = [from: number, to: number];

/**
 * PURE. From each straight double quote to the one that pairs with it, in order.
 * An odd one out (an inch mark, a slip) makes every pairing a guess, so all from
 * the first to the last is then inside, and to the end of a cut text.
 */
function doubleQuoted(text: string, cut: boolean): Span[] {
  const marks = Array.from(text.matchAll(DOUBLE_QUOTE), ({ index }) => index);
  if (marks.length % 2 === 1) {
    const end = cut ? text.length : marks.at(-1);
    return [[marks[0], end ?? text.length]];
  }
  return marks.flatMap((at, index): Span[] =>
    index % 2 === 0 ? [[at, marks[index + 1]]] : []
  );
}

/**
 * PURE. From each opening bracket or quote mark to the mark that closes it. One
 * that is never closed is a slip or a smiley, except in a cut text, where what
 * closes it may be what was cut off.
 */
function enclosed(text: string, cut: boolean): Span[] {
  const spans = doubleQuoted(text, cut);
  const open: { at: number; closer: string }[] = [];
  const close = (closer: string, at: number) => {
    const depth = open.findLastIndex((mark) => mark.closer === closer);
    if (depth >= 0) {
      spans.push([open[depth].at, at]);
      open.length = depth;
    }
  };
  for (let at = 0; at < text.length; at++) {
    const char = text.charAt(at);
    const before = text.charAt(at - 1) || " ";
    const after = text.charAt(at + 1) || " ";
    if (char === "'") {
      // Between two letters it is an apostrophe: "don't".
      if (!(WORD_CHAR.test(before) || ENDS_IN_SPACE.test(after))) {
        open.push({ at, closer: char });
      } else if (!WORD_CHAR.test(after)) {
        close(char, at);
      }
    } else if (PAIRS[char]) {
      open.push({ at, closer: PAIRS[char] });
    } else if (
      CLOSERS.has(char) &&
      !(char === "’" && LETTER.test(before) && LETTER.test(after))
    ) {
      close(char, at);
    }
  }
  return cut
    ? [...spans, ...open.map(({ at }): Span => [at, text.length])]
    : spans;
}

/**
 * PURE. The stretches in which no sentence ends: a list, and whatever follows a
 * line that ends in ":". What announces them may be what says "we do not". One
 * closes at a blank line followed by ordinary text.
 */
function listed(text: string): Span[] {
  const spans: Span[] = [];
  let from: number | null = null;
  let filled = false;
  let blank = false;
  let offset = 0;
  for (const line of text.split("\n")) {
    const written = line.trim() !== "";
    const item = LIST_ITEM.test(line);
    const after = blank && filled && written && !item && !INDENTED.test(line);
    if (from !== null && after) {
      spans.push([from, offset - 1]);
      from = null;
    }
    blank = !written;
    if (written) {
      filled = from !== null || item;
      from ??= item ? offset : null;
      if (from === null && ANNOUNCES.test(line)) {
        from = offset + line.length + 1;
      }
    }
    offset += line.length + 1;
  }
  return from === null ? spans : [...spans, [from, text.length]];
}

/** PURE. Whether no sentence of `text` opens with a capital, "I" aside. */
function typedWithoutCapitals(text: string): boolean {
  return Array.from(text.matchAll(FIRST_WORDS)).every(({ groups }) => {
    const word = groups?.word ?? "";
    return PRONOUN_I.test(word) || !CAPITAL_FIRST.test(word);
  });
}

/**
 * PURE. Whether the full stop after `before` belongs to what precedes it: an
 * abbreviation, listed or shaped like one, an initial or an item's number.
 */
function isHeldStop(before: string): boolean {
  const word = LAST_WORD.exec(before)?.[0];
  if (word === undefined) {
    return ENDS_IN_SPACE.test(before);
  }
  const plain = word.normalize("NFD").replace(MARKS, "");
  return (
    LIST_NUMBER.test(before) ||
    ABBREVIATIONS.has(plain.toLowerCase()) ||
    ONE_LETTER.test(plain) ||
    SHORT_NAME.test(plain) ||
    (LATIN_WORD.test(plain) && !VOWEL.test(plain))
  );
}

/** PURE. Whether this mark certainly ends a sentence. */
function isEnd(text: string, match: RegExpExecArray, bare: boolean): boolean {
  const { stop, tail, wide, wideTail } = match.groups ?? {};
  const mark = stop ?? wide;
  const closing = tail ?? wideTail;
  if (
    PAUSE.test(mark) ||
    BRACKET_TAIL.test(closing) ||
    (QUOTE_TAIL.test(closing) && mark !== ".")
  ) {
    return false;
  }
  if (wide) {
    return true;
  }
  const before = text.slice(0, match.index);
  if (
    // "Do. Not. Ever." is one sentence said slowly.
    ONE_WORD.test(before) ||
    (mark.includes("!") && NAME_BEFORE.test(before)) ||
    (mark === "." && isHeldStop(before))
  ) {
    return false;
  }
  const next = text.slice(match.index + match[0].length).replace(OPENERS, "");
  return (bare ? ANY_LETTER : NEW_SENTENCE).test(next);
}

/**
 * PURE. Where a sentence of `text` certainly starts, after the first.
 *
 * THE ONE RULE: WHEN IT IS NOT CERTAIN, JOIN. Showing more is harmless; showing
 * less can drop a "not" and turn the meaning round. So only ".", "!", "?" and
 * their wide forms end a sentence, and only when
 * - a new one visibly starts: a capital, a script without capitals, or any
 *   letter in a text typed without them;
 * - it is no pause ("...") and stands outside brackets and quote marks;
 * - it is in no list and under no line that ends in ":";
 * - what it ends is more than one word, and no "!" sits on a possible name;
 * - a full stop does not belong to an abbreviation, an initial or a number.
 * A line break, a blank line, ";", ":" and a dash end nothing.
 */
function sentenceStarts(
  text: string,
  {
    bare = typedWithoutCapitals(text),
    cut = false,
  }: { bare?: boolean; cut?: boolean } = {}
): number[] {
  const spans = enclosed(text, cut);
  const lists = listed(text);
  return Array.from(text.matchAll(SENTENCE_END)).flatMap((match) => {
    const next = match.index + match[0].length;
    const held =
      next >= text.length ||
      lists.some(([from, to]) => next >= from && next <= to) ||
      spans.some(([from, to]) => from < match.index && to >= next);
    return held || !isEnd(text, match, bare) ? [] : [next];
  });
}

/**
 * PURE. Where `wanted` first stands in `passage` after `norm`, starting and
 * ending where a word does: "happy with the audit" does not stand in "unhappy
 * with the audit". A full stop or an underscore beside a letter is such a place.
 */
function findWords(
  passage: string,
  wanted: string
): { start: number; end: number } | null {
  if (!norm(passage).includes(wanted)) {
    return null;
  }
  const edges = [
    ...new Set([
      ...Array.from(WORD_SEGMENTS.segment(passage), ({ index }) => index),
      ...Array.from(passage.matchAll(STOP_EDGE), ({ index }) => index),
      passage.length,
    ]),
  ].toSorted((a, b) => a - b);
  for (const [at, start] of edges.entries()) {
    if (
      ENDS_IN_SPACE.test(passage.charAt(start)) ||
      !norm(passage.slice(start)).startsWith(wanted)
    ) {
      continue;
    }
    const end = edges
      .slice(at + 1)
      .find((edge) => norm(passage.slice(start, edge)) === wanted);
    if (end !== undefined) {
      return { start, end };
    }
  }
  return null;
}

/** PURE. The whole sentences of `passage` that hold `wanted`, as they stand. */
function sentencesAround(passage: string, wanted: string): string | null {
  const found = findWords(passage, wanted);
  if (!found) {
    return null;
  }
  const starts = sentenceStarts(passage);
  const from = starts.findLast((start) => start <= found.start) ?? 0;
  const to = starts.find((start) => start >= found.end) ?? passage.length;
  return passage.slice(from, to).trim();
}

/** PURE. The words of a text without its links, for comparing. */
function wordList(text: string): string[] {
  const plain = text.replace(LINKS, " ").replace(ENTITIES, " ");
  return Array.from(
    WORD_SEGMENTS.segment(plain.normalize("NFKC").toLowerCase())
  ).flatMap(({ isWordLike, segment }) => (isWordLike ? [segment] : []));
}

/**
 * PURE. Whether the text says anything beside the title and links. A line that
 * is a link and its label ("Source: …", "via …") says nothing.
 */
function hasOwnText(title: string, text: string): boolean {
  const said = text.split("\n").flatMap((line) => {
    const words = wordList(line);
    return line.search(LINKS) >= 0 && words.length <= LABEL_WORDS ? [] : words;
  });
  const beside = ` ${said.join(" ")} `.replaceAll(
    ` ${wordList(title).join(" ")} `,
    " "
  );
  return beside.trim() !== "";
}

/** PURE. Whether the title's sentence is finished by the text. */
function runsOn(title: string, text: string): boolean {
  return (
    TRAILS_OFF.test(title) ||
    STARTS_MIDWAY.test(text) ||
    (CAPITAL.test(title) && !ENDS_ITSELF.test(title) && STARTS_LOWER.test(text))
  );
}

/**
 * PURE. The texts of a signal that are its author's words, each on its own, with
 * a `HOLE` over what is not.
 *
 * A comment's title is not its author's words. A post with nothing but its title
 * and links for a text is a link or a bare headline, which may be a newspaper's
 * words: nothing in it can be quoted. Where the title runs on into the text,
 * neither the title nor the sentence that finishes it stands alone.
 */
function ownPassages({ signal, kind }: RunSignal): string[] {
  const { snippet, title } = signal;
  if (kind === "post" && !hasOwnText(title, snippet)) {
    return [];
  }
  let text = snippet.replace(QUOTED_LINE, (line) => HOLE.repeat(line.length));
  // At the cut the last sentence may go on: only what certainly ended stays.
  if ([...snippet].length >= SNIPPET_CUT_CHARS) {
    text = text.slice(0, sentenceStarts(text, { cut: true }).at(-1) ?? 0);
  }
  if (kind === "comment") {
    return [text];
  }
  if (runsOn(title, text)) {
    const seam = title.length + 1;
    const resume =
      sentenceStarts(`${title}\n${text}`, {
        bare: typedWithoutCapitals(text),
      }).find((start) => start > seam) ?? seam + text.length;
    return [HOLE.repeat(resume - seam) + text.slice(resume - seam)];
  }
  return PLACEHOLDER_TITLE.test(title) ? [text] : [title, text];
}

/**
 * PURE. Can any of its words ever be quoted? Asked before a run pays to read it:
 * a bare headline or a signal that names no thread can support no candidate.
 */
export function isQuotable(read: RunSignal): boolean {
  return (
    PublicTextSchema.safeParse({ ...read.signal, community: read.community })
      .success && ownPassages(read).some((passage) => passage.trim() !== "")
  );
}

function hasQuoteLength(text: string): boolean {
  return text.length >= MIN_QUOTE_CHARS && text.length <= MAX_QUOTE_CHARS;
}

/**
 * PURE. The sentences that hold the cited words, or null. Both the words cited
 * and the sentences returned must have a quote's length.
 *
 * `runSignals` holds the signals the model was shown, by the reference number it
 * was shown them under. No other signal can be quoted.
 */
export function verifyQuote(
  cited: { ref: number; quote: string },
  runSignals: ReadonlyMap<number, RunSignal>
): Omit<VerifiedQuote, "speaker" | "levels"> | null {
  const found = runSignals.get(cited.ref);
  const wanted = norm(cited.quote);
  if (!(found && hasQuoteLength(wanted))) {
    return null;
  }
  // The stored shape is the rule: a source a run does not read, a signal that
  // names no thread or one with no web address cannot be quoted.
  const where = PublicTextSchema.safeParse({
    ...found.signal,
    community: found.community,
  });
  if (!where.success) {
    return null;
  }
  for (const passage of ownPassages(found)) {
    const text = sentencesAround(passage, wanted);
    // The first place the words stand decides.
    if (text !== null) {
      return hasQuoteLength(text) && !text.includes(HOLE)
        ? { ...where.data, text }
        : null;
    }
  }
  return null;
}
