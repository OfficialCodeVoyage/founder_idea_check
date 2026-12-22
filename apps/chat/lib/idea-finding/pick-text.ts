/**
 * What "Pick this problem" puts in the founder's idea box.
 *
 * The founder sends it as their own first message, so the interviewer, the
 * extractor and the gate judge read it under the founder's name (ADR-0007). It
 * therefore NEVER HOLDS THE SUGGESTED STATEMENT OR TARGET USER, nor the market. It
 * is the same text for every pick, and the project itself says which problem it is.
 *
 * That is not enough on its own: "posts" or "interviews" can stand in a suggestion
 * too. So the guard takes these sentences out of a message before it looks for the
 * founder's words (`lib/phases/founder-words.ts::typedPassages`). It reads them from
 * here. A new wording needs no change there, but a message sent with the old one is
 * then no longer known as ours: `extract.test.ts` holds the cases.
 */

/** While the box says this, Start makes a project of the pick. */
export const PICK_SENTENCE = "I picked a problem from public posts.";

export const PICK_TEXT = `${PICK_SENTENCE} It is a suggestion, not something I know.

Ask me, one at a time, what the problem is and who has it, so that I say both in my own words. Then help me plan interviews with people who might have it.`;
