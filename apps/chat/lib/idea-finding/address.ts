/**
 * DOES A TEXT HOLD AN ADDRESS: of a web page, of a mailbox, or a Reddit user's
 * name? In a write-up it was carried over from a stranger's post, and a write-up
 * can become a fact of a project; in a quote it can name a person or sell a site.
 * PURE.
 */

const MARKED = /https?:|www\.|@|\bu\/\w/i;

/** Words with dots between them, and what follows a slash: "app.example.com/buy". */
const DOTTED =
  /[\p{L}\p{N}][\p{L}\p{N}-]*(?:\.[\p{L}\p{N}][\p{L}\p{N}-]*)+(?<path>\/[^\s/])?/gu;
const LETTER = /\p{L}/u;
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

/**
 * `strict` also refuses what is only probably an address. For a statement and a
 * target user, which a model wrote and can write again; not for a quote, where it
 * would drop people's ordinary words.
 */
export function holdsAddress(
  text: string,
  { strict = false }: { strict?: boolean } = {}
): boolean {
  // NFKC, so that a full-width full stop or @ is one.
  const plain = text.normalize("NFKC").replace(INVISIBLE, "");
  if (MARKED.test(plain)) {
    return true;
  }
  for (const { 0: run, groups } of plain.matchAll(DOTTED)) {
    const hasPath = groups?.path !== undefined;
    const labels = run.split("/")[0].toLowerCase().split(".");
    for (const [index, ending] of labels.entries()) {
      const name = labels[index - 1];
      if (name === undefined) {
        continue;
      }
      // "e.g.", "a.m." and "3.5" have a single letter or a number before the dot.
      const isNamed = name.length > 1 && LETTER.test(name);
      const isDoubtful = isNamed && DOUBTFUL_ENDINGS.has(ending);
      if (
        SITE_ENDINGS.has(ending) ||
        (isDoubtful && (strict || hasPath)) ||
        (isNamed && strict && hasPath && LETTER.test(ending))
      ) {
        return true;
      }
    }
  }
  return false;
}
