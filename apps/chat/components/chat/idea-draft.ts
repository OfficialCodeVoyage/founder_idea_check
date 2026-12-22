import { PICK_SENTENCE } from "@/lib/idea-finding/pick-text";

/**
 * A TEXT FOR THE HOME SCREEN'S IDEA BOX, left by another screen on its way there.
 *
 * In memory and never in the URL, on purpose: a link that fills the box could be
 * sent by anyone, and the founder would be one key away from starting a paid
 * test with a stranger's words.
 *
 * Taken once: `idea-start.tsx` clears it when it has shown it, and
 * `app/(chat)/chat-route-host.tsx` when the founder ends up somewhere else.
 *
 * Written only from a click handler, so on the server, where this module is
 * shared by every request, it stays empty.
 */

/** A problem candidate the founder picked, which Start makes a project of. */
export type PickedProblem = {
  candidateId: string;
  /** What that project will be called: "Hotels, problem 3". */
  projectName: string;
};

export type IdeaDraft = {
  text: string;
  /** Null for a text that is only a text, and for an empty box. */
  pick: PickedProblem | null;
};

const EMPTY_DRAFT: IdeaDraft = { pick: null, text: "" };

let draft = EMPTY_DRAFT;

export function leaveIdeaDraft(left: IdeaDraft) {
  draft = left;
}

/** Reads without clearing, because React may run a state initializer twice. */
export function readIdeaDraft(): IdeaDraft {
  return draft;
}

export function clearIdeaDraft() {
  draft = EMPTY_DRAFT;
}

/**
 * PURE. The pick, for as long as the box still says that a problem was picked. The
 * founder can change and add everything around that sentence. Without it (cleared,
 * edited, another idea typed) Start makes an ordinary project.
 *
 * WORKED OUT FROM THE TEXT AND NEVER KEPT BESIDE IT, so that no edit can leave
 * the id of a pick behind another idea, and what is sent always says what the
 * project is.
 */
export function pickBehind(
  { pick }: IdeaDraft,
  typed: string
): PickedProblem | null {
  return pick && typed.includes(PICK_SENTENCE) ? pick : null;
}
