/**
 * DOES A TEXT HOLD AN ADDRESS: of a web page, of a mailbox, or a Reddit user's
 * name? In a write-up it was carried over from a stranger's post, and a write-up
 * can become a fact of a project; in a quote it can name a person or sell a site.
 * PURE.
 */

/** A full link, an e-mail address or a user's name. */
const LINKED = /https?:|:\/\/|@|\bu\/\w/i;

/**
 * Words with dots between them, "app.example.com", and what follows at once. A
 * site also answers to its name with a full stop behind it: "example.com./buy".
 */
const DOTTED =
  /[\p{L}\p{N}][\p{L}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}-]*)+(?=(?<rest>(?:\.*[/\\?#:]\S*)?))/gu;
const LETTER = /\p{L}/u;
/** "/buy", "?ref=me" and ":8080", but not the "?" that ends a question. */
const LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const SLASH = /^\.*[/\\]/;
/** No ending of a web address has one letter or a number: "a.m./p.m.", "3.5/5". */
const ENDING = /^\p{L}{2,}$/u;
/** What makes the words behind it part of a link, a mailbox or another name. */
const JOINED_BEFORE = /(?:\/\/|[@_])$/;
const WWW = /^www\./;
/** Zero-width and other format characters, which hide an address from a pattern. */
const INVISIBLE = /\p{Cf}/gu;

/**
 * Endings of web addresses that are no English word. The plausible ones, not all
 * of the more than a thousand there are.
 */
const SITE_ENDINGS: ReadonlySet<string> = new Set(
  "com net org info biz edu gov app dev tech cloud xyz website software agency solutions systems io co ai uk de fr eu ca au nz nl es ie ch se dk fi pl ru ua cn jp kr br mx za tr cz gr ro hu sg hk ae tv cc gg gl ly sh fm vc ws pw tk".split(
    " "
  )
);
/**
 * Endings that are also words, as in "it took hours.so I left": after a full stop
 * with no space behind it they may only be the next sentence.
 */
const DOUBTFUL_ENDINGS: ReadonlySet<string> = new Set(
  "me us it is in at be to so no my am as by do im id la pt online site store shop live world work today help team one pro club tools tips guru expert care life news blog space page link zone digital services group company business network media center email chat page run fyi new now how".split(
    " "
  )
);

/** Endings of files, as in "Node.js/React". No web address has one. */
const FILE_ENDINGS: ReadonlySet<string> = new Set(
  "js ts jsx json csv xls xlsx pdf doc docx txt xml html php exe".split(" ")
);
/**
 * Hosts that lead to one person's chat or page. An address without a path too:
 * "joe.t.me" is a whole one, and no sentence ends and goes on like this.
 */
const CONTACT_HOSTS: ReadonlySet<string> = new Set(
  "t.me m.me wa.me fb.me ig.me g.page".split(" ")
);

type Domain = {
  /** In lower case and without "www.". */
  name: string;
  /** The name alone: no path, and no part of a link or a mailbox. */
  isBare: boolean;
  /** Only probably a domain: it can also be two sentences without a space. */
  isDoubtful: boolean;
};

/** NFKC, so that a full-width full stop or @ is one. */
function toPlain(text: string): string {
  return text.normalize("NFKC").replace(INVISIBLE, "");
}

/**
 * A NAME, AN ENDING AND A SLASH IS A LINK, WHATEVER THE NAME AND THE ENDING ARE:
 * "t.me/joe" and "linktr.ee/joe" as much as "hotelfix.com/buy". The lists of
 * endings are for a name that nothing follows, which can be two sentences.
 */
function readDomains(plain: string): Domain[] {
  return Array.from(plain.matchAll(DOTTED)).flatMap((match) => {
    const run = match[0].toLowerCase();
    const rest = match.groups?.rest ?? "";
    const hasPath = LETTER_OR_NUMBER.test(rest);
    let isCertain = WWW.test(run);
    let isDoubtful = false;
    const labels = run.split(".");
    for (const [index, label] of labels.entries()) {
      const before = labels[index - 1];
      if (before === undefined) {
        continue;
      }
      // No ending has a hyphen: "hotelfix.com- it works".
      const [ending] = label.split("-");
      // One letter can be a name, "t.me". Two in a row are an abbreviation that
      // the next word touches: "from 11 p.m.to 7", "e.g.hotels/motels".
      const isAbbreviation =
        before.length === 1 && labels[index - 2]?.length === 1;
      const isNamed = LETTER.test(before) && !isAbbreviation;
      const isAlsoAWord = isNamed && DOUBTFUL_ENDINGS.has(ending);
      const isBeforePath =
        isNamed &&
        hasPath &&
        index === labels.length - 1 &&
        ENDING.test(ending);
      isCertain ||=
        SITE_ENDINGS.has(ending) ||
        CONTACT_HOSTS.has(`${before}.${ending}`) ||
        (isAlsoAWord && hasPath) ||
        (isBeforePath && SLASH.test(rest) && !FILE_ENDINGS.has(ending));
      isDoubtful ||= isAlsoAWord || isBeforePath;
    }
    return isCertain || isDoubtful
      ? [
          {
            isBare: !(
              hasPath || JOINED_BEFORE.test(plain.slice(0, match.index))
            ),
            isDoubtful: !isCertain,
            name: run.replace(WWW, ""),
          },
        ]
      : [];
  });
}

/**
 * For a statement and a target user: also refuses what is only probably an
 * address, because a model wrote the text and the text can become a fact.
 */
export function holdsAddress(text: string): boolean {
  const plain = toPlain(text);
  return LINKED.test(plain) || readDomains(plain).length > 0;
}

/**
 * For a quote. Lets through what is only probably an address, or it would drop
 * people's ordinary words, and the bare name of a site in `commonDomains`.
 */
export function holdsUnquotableAddress(
  text: string,
  commonDomains: ReadonlySet<string>
): boolean {
  const plain = toPlain(text);
  return (
    LINKED.test(plain) ||
    readDomains(plain).some(
      ({ name, isBare, isDoubtful }) =>
        !(isDoubtful || (isBare && commonDomains.has(name)))
    )
  );
}

const MIN_THREADS_TO_BE_COMMON = 3;

/**
 * The sites whose bare name people use in at least three threads, as hotels do
 * with "Booking.com": a name many use is not one person's advert.
 *
 * THREADS ARE COUNTED, NOT MENTIONS, because an advert can be posted again and
 * again in one. Only a post's text is read, not its title: a comment carries the
 * title of its story, and `./score.ts::uniqueSignals`, which has to come first,
 * tells copies of one post by the text. A link or a mailbox names no site.
 */
export function findCommonDomains(
  signals: readonly { signal: { snippet: string; threadId?: string } }[]
): ReadonlySet<string> {
  const threads = new Map<string, Set<string>>();
  for (const { signal } of signals) {
    if (signal.threadId === undefined) {
      continue;
    }
    for (const { name, isBare } of readDomains(toPlain(signal.snippet))) {
      if (isBare) {
        const naming = threads.get(name) ?? new Set();
        threads.set(name, naming.add(signal.threadId));
      }
    }
  }
  return new Set(
    [...threads]
      .filter(([, naming]) => naming.size >= MIN_THREADS_TO_BE_COMMON)
      .map(([name]) => name)
  );
}
