/**
 * What "Pick this problem" puts in the founder's idea box.
 *
 * The founder sends it as their own first message, so the interviewer, the
 * extractor and the gate judge read it as the founder's words (ADR-0007). It
 * therefore NEVER HOLDS THE SUGGESTED STATEMENT OR TARGET USER, nor the market:
 * a word it shared with them could pass for the founder stating them
 * (`lib/phases/founder-words.ts::founderWordsFor`). It is the same text for every
 * pick, and the project itself says which problem it is.
 */

/** While the box says this, Start makes a project of the pick. */
export const PICK_SENTENCE = "I picked a problem from public posts.";

export const PICK_TEXT = `${PICK_SENTENCE} It is a suggestion, not something I know.

Ask me, one at a time, what the problem is and who has it, so that I say both in my own words. Then help me plan interviews with people who might have it.`;
