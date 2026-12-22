import {
  type CriterionClosure,
  type CriterionStatus,
  type GateDecisionValue,
  type GateObstacle,
  GateVerdictSchema,
  PHASE_COUNT,
  type PhaseDefinition,
} from "./types";

/**
 * THE CLOSED LOOP — pure.
 *
 * The gate runs AFTER a turn, in `after()`, once the response has already been
 * flushed. There is therefore no in-band channel back into the turn that was
 * judged: the verdict's only landing site is the SYSTEM PROMPT of the NEXT
 * turn. That is what this file renders.
 *
 * It matters more than it looks. The chat path shows the model at most the last
 * five messages (route.ts / core-chat-agent.ts), while the gate judges the whole
 * project transcript — so a gap found eight turns ago is invisible to the model
 * unless the system prompt carries it. This block is the carrier.
 *
 * DISCIPLINE: imports ./types only. No zod beyond what types re-exports, no DB,
 * no model, no clock, no I/O. Every function here runs under vitest with no API
 * key — which is the point, because the refusal sentence is the single most
 * important string in the product and must not ship untested.
 */

// ─────────────────────────────────────────────────────────────────────────────
// The persisted row, projected.
// ─────────────────────────────────────────────────────────────────────────────

/** The shape of a ProjectPhase row, as far as the prompt is concerned. */
export type PhaseRowLike = {
  status: string;
  decision: string | null;
  reason: string | null;
  nextQuestion: string | null;
  /** `json("verdict")`, i.e. genuinely `unknown`. Parsed, never cast. */
  verdict: unknown;
  attemptCount: number;
};

export type PhaseGateState = {
  /** NULL means the gate has never run for this phase — turn 1. */
  decision: GateDecisionValue | null;
  reason: string | null;
  nextQuestion: string | null;
  /** Ordered gap sentences, sanitised. Empty when the verdict is unusable. */
  missing: string[];
  attemptCount: number;
  /**
   * HOW MANY CRITERIA THE JUDGE ACTUALLY SCORED — `perCriterion.length`.
   *
   * Zero is the signature of `lib/phases/gate.ts::failClosedVerdict`,
   * which returns `perCriterion: []` and `missing: [reason]`. Without this
   * number, that shape is indistinguishable from a real refusal naming one
   * gap — so a UI listing `missing` would tell a founder that ONE thing is
   * missing when in fact the gate never ran and all the criteria are still
   * pending. `missing` is a branch-specific sentence list, not the criterion
   * list, and this is what says so.
   */
  criteriaAssessed: number;
  /**
   * WHAT THE JUDGE SAID ABOUT EACH CRITERION — id and status, nothing else.
   *
   * Until this existed the projection counted `perCriterion.length` and then
   * discarded the evaluations, so the only surface a founder reads mid-
   * conversation could say how MANY criteria were judged and never WHICH. The
   * full list of eight, with met / partial / unmet / could-not-be-assessed
   * against each, lived a navigation away on the Phases screen.
   *
   * ID AND STATUS ONLY. `evidence`, `gap` and `nextQuestion` are model-written
   * prose, and this projection feeds both the system prompt and the client. The
   * gap sentences already travel, sanitised and capped, through `missing`;
   * carrying them a second time here would be a second, unsanitised route.
   *
   * EMPTY HAS TWO CAUSES AND THEY ARE NOT THE SAME. `failClosedVerdict` writes
   * `perCriterion: []` — nothing was judged — and an unparseable blob yields
   * the same empty array. `criteriaAssessed` and `verdictReadable` are what
   * tell them apart. A caller must never read a length of zero as "eight
   * criteria came back untouched".
   */
  perCriterion: readonly { criterionId: string; status: CriterionStatus }[];
  /**
   * Did the stored verdict blob still parse?
   *
   * False collapses into `missing: []` above, which on a BLOCK reads as
   * "refused and named no gap" — a different fact from "we can no longer read
   * what it said". Callers must keep the two apart.
   */
  verdictReadable: boolean;
  /**
   * WHICH RULE FIRED, as data rather than as a headline over a list of strings.
   *
   * NULL means the stored verdict predates the field, or the gate PASSed.
   * Callers must not read a null as "an ordinary missing gap": the whole reason
   * this exists is that `fieldwork-required` and `evidence-missing` demand
   * opposite instructions, and folding them together is what produced a gate
   * asking a founder to invent four rubric scores.
   */
  obstacle: GateObstacle | null;
};

/**
 * Longest gap sentence, reason or question that reaches the MODEL.
 *
 * A PROMPT BUDGET, SO IT IS APPLIED WHERE THE PROMPT IS RENDERED (`forPrompt`),
 * not in the projection. This used to be the projection's own cap, and because
 * the projection also feeds the rail's popover and the verdict card, a founder
 * read the gate's reason and next question cut off mid-word at 300 characters
 * ("four evide", "how you will reach them, h"). The model's text is unchanged
 * by the move: it still receives exactly the first 300 characters.
 */
const MAX_GAP_LENGTH = 300;
/**
 * Longest sentence the PROJECTION carries to the client. Not a design limit:
 * gap sentences, reasons and questions are model-written and unbounded in the
 * schema, so this keeps a runaway reply from riding the polled `getState`
 * payload. Past it the text is cut at a word boundary with an ellipsis, so what
 * a reader sees is visibly an excerpt and never a sentence that merely stops.
 */
const MAX_PROJECTED_LENGTH = 2000;
/** Punctuation and space left dangling once a sentence is cut at a word. */
const TRAILING_BREAK = /[\s,;:—-]+$/;

/** A description's own full stop, dropped so it can sit inside parentheses. */
const TRAILING_STOP = /[.\s]+$/;
/**
 * Most gaps that reach the MODEL. `missing[0]` is the one that matters there.
 *
 * THE CAP BELONGS TO THE PROMPT, NOT TO THE PROJECTION, and it moved here from
 * `toPhaseGateState` once the gate started reporting the whole open blocking
 * set on every BLOCK rather than only the group that decided the verdict. Two
 * phases define nine criteria and one defines ten, so a first-turn refusal can
 * legitimately name more than six — and the verdict card renders this same list
 * as the complete answer to "what is in my way", under a heading that counts
 * it. Capping in the projection would have made that heading quietly wrong and
 * hidden real gaps from the one surface that exists to show them.
 */
const MAX_GAPS = 6;
const DECISIONS: readonly string[] = ["PASS", "WARN", "BLOCK"];

/** Cuts `text` to at most `max` characters at a word boundary, marked with "…". */
function clipAtWord(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  const room = text.slice(0, max - 1);
  const lastSpace = room.lastIndexOf(" ");
  // A space only counts when it leaves most of the budget in use; one word that
  // is itself longer than the budget is cut where it stands rather than lost.
  const kept = lastSpace > max / 2 ? room.slice(0, lastSpace) : room;
  return `${kept.replace(TRAILING_BREAK, "")}…`;
}

function sanitizeGap(text: string): string {
  return clipAtWord(text.replace(/\s+/g, " ").trim(), MAX_PROJECTED_LENGTH);
}

/** What the model receives of a projected sentence: its first 300 characters. */
function forPrompt(text: string): string {
  return text.slice(0, MAX_GAP_LENGTH);
}

function sanitizeSentence(text: string | null): string | null {
  if (!text) {
    return null;
  }
  const clean = sanitizeGap(text);
  return clean.length > 0 ? clean : null;
}

/**
 * PURE. Projects a ProjectPhase row into what the prompt renderer needs.
 *
 * `verdict` is a `json` column, so it is `unknown` and may hold a legacy or
 * hand-edited blob. It is PARSED with GateVerdictSchema, not cast: `missing[]`
 * goes straight into the model's instructions, and a cast would let arbitrary
 * text be injected there. A verdict that does not parse contributes no gaps —
 * the decision, reason and nextQuestion columns still carry the refusal.
 *
 * Returns null for a missing row and for a row the gate has never written, so
 * the caller can tell "not assessed yet" from "assessed and blocked". Neither
 * this nor the rail may collapse the two: the rail resolves a null decision to
 * its own `unassessed` state in `describeRail` (lib/phases/rail.ts), whose
 * branch order deliberately mirrors buildPhaseDirective's, and the SYSTEM
 * PROMPT must not refuse the first message of a project with no gap to name.
 */
export function toPhaseGateState(
  row: PhaseRowLike | null | undefined
): PhaseGateState | null {
  if (!row || row.decision === null || !DECISIONS.includes(row.decision)) {
    return null;
  }
  const parsed = GateVerdictSchema.safeParse(row.verdict);
  const missing = parsed.success
    ? parsed.data.missing.map(sanitizeGap).filter((g) => g.length > 0)
    : [];
  return {
    decision: row.decision as GateDecisionValue,
    reason: sanitizeSentence(row.reason),
    nextQuestion: sanitizeSentence(row.nextQuestion),
    missing,
    attemptCount: row.attemptCount,
    criteriaAssessed: parsed.success ? parsed.data.perCriterion.length : 0,
    perCriterion: parsed.success
      ? parsed.data.perCriterion.map((e) => ({
          criterionId: e.criterionId,
          status: e.status,
        }))
      : [],
    verdictReadable: parsed.success,
    obstacle: parsed.success ? parsed.data.obstacle : null,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// The directive.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * After this many gate runs on the same phase, re-asking the same question is
 * the deadlock the founder cannot escape. The directive changes shape instead:
 * name the criterion, and offer a way to get the evidence or reframe.
 *
 * This is the first thing in the codebase to READ ProjectPhase.attemptCount,
 * which phase-queries.ts has been incrementing since the column existed.
 */
export const REPEAT_ATTEMPT_THRESHOLD = 3;

export const DIRECTIVE_HEADING = "## Gate status";

/**
 * WHEN THIS VERDICT WAS TAKEN, stated in the prompt itself.
 *
 * The gate runs in `after()`, once the previous reply has flushed, so the
 * verdict in this block describes the conversation as it stood BEFORE the
 * message the model is now answering. That lag is structural and not a bug —
 * the judge cannot judge a reply that has not been written.
 *
 * The BUG was presenting that snapshot as the present tense and ordering the
 * model to act on it unconditionally. The founder who supplied the missing
 * evidence was told "Phase 4 is not closed yet. The specific gap is still the
 * same" on the very turn the gate wrote PASS, and on another turn the entire
 * reply was the previous verdict's `nextQuestion` re-asked at a founder who had
 * just answered it. The model was not confused; it obeyed.
 *
 * So the vintage is named, and every instruction below that acts on the verdict
 * is conditioned on the founder's latest message first.
 */
const VERDICT_VINTAGE =
  "VINTAGE: this verdict predates the message you are answering and has not seen it. Read that message first. If it supplies what the gap asks for, build on it — do not restate the gap as open, and do not re-ask what it answered.";

/**
 * The phase brief mandates one question at a time, and the base system prompt
 * (lib/ai/prompts.ts) comes first in the same prompt. That base prompt used to
 * demand answers that were "informative, long and very detailed" with
 * "markdown format and tables too"; without this line a refusal arrived as a
 * 600-word markdown table about why the assistant was refusing. Those two lines
 * are gone from the base prompt, but this override stays: the base prompt is
 * shared with every non-phase chat and can grow again, and this is the line
 * that holds the interviewer's voice whatever is said above it.
 *
 * TOOL CALLS ARE COVERED EXPLICITLY. The override used to speak only about the
 * reply, so the long-form mandate was obeyed through createTextDocument
 * instead: a 296-character reply next to a 26KB unrequested document, one
 * instruction obeyed twice. A document is still allowed when the founder asks
 * for one — the fieldwork instrument is a legitimate thing to write down — but
 * not as a way round the brevity rule.
 */
const STYLE_OVERRIDE =
  "Formatting override, and it outranks anything said earlier in this prompt: no tables, no headings, no bulleted essays, no long answers, in replies and tool calls alike. A few sentences and then one question. Never ask two questions in one turn. Write a document only when the founder asks for one, never to deliver the long answer this rule forbids.";

export type PhaseDirectiveInput = {
  /** The phase the founder is in right now. */
  phase: PhaseDefinition;
  /** The gate row for `phase`, or null when the gate has not run for it. */
  state: PhaseGateState | null;
  /** The phase immediately before `phase`, when it is recorded as passed. */
  previousPhase: PhaseDefinition | null;
  nextPhase: PhaseDefinition | null;
  /** Every phase is passed. `phase` is then the last one. */
  workflowComplete: boolean;
  /**
   * The criterion target of the founder's latest message (CONTEXT.md),
   * already resolved against `phase` by the caller. Absent when nothing was
   * targeted or the target did not name a criterion of this phase.
   */
  target?: DirectiveTarget | null;
  /**
   * Titles of the current phase's offline-only exit criteria that the last
   * verdict did not count as met, in definition order. Built by the caller
   * from the phase DEFINITION (humanised ids), never from model or founder
   * text. Absent or empty: no planning paragraph (`fieldworkPlanLines`).
   */
  openFieldworkTitles?: readonly string[];
  /**
   * Keys of the facts market idea finding suggested and the founder has not
   * stated, stored or deleted (`lib/phases/types.ts::unstatedSuggestions`). Keys,
   * never values. Absent or empty: no paragraph (`suggestedFactLines`).
   */
  suggestedFactKeys?: readonly string[];
};

/**
 * WHAT THE FOUNDER SAID THEIR MESSAGE WAS FOR — and only server-side text.
 *
 * Every text field here is copied from the phase DEFINITION, never from the
 * founder's input: the composer saves an id on the message,
 * `lib/phases/runtime.ts::buildPhaseSystemBlock` looks it up among the current
 * phase's exit criteria, and only what the definition says about that
 * criterion reaches the prompt. An id that matches nothing is dropped there,
 * so no client string is ever interpolated below.
 */
export type DirectiveTarget = {
  /** The criterion's id, humanised ("willingness-to-pay" → "Willingness to pay"). */
  title: string;
  description: string;
  closure: CriterionClosure;
  /** The last verdict scored this criterion `met`. */
  alreadyMet: boolean;
};

function phaseLabel(phase: PhaseDefinition): string {
  return `phase ${phase.order} of ${PHASE_COUNT} (${phase.title})`;
}

function gapLines(missing: string[]): string[] {
  if (missing.length === 0) {
    return [];
  }
  // Capped HERE rather than in the projection: this is the prompt's budget, and
  // the card downstream needs the whole list. Ordered by the phase definition
  // upstream, so a cut tail is the end of the phase's criteria rather than an
  // arbitrary slice.
  const shown = missing.slice(0, MAX_GAPS);
  const rest = missing.length - shown.length;
  const lines = [
    "What is still missing:",
    ...shown.map((g) => `- ${forPrompt(g)}`),
  ];
  if (rest > 0) {
    // Never silently. A prompt that lists six of nine gaps and says so cannot
    // tell the founder the phase is nearly closed.
    lines.push(
      `- ...and ${rest} more open ${rest === 1 ? "criterion" : "criteria"} not listed here.`
    );
  }
  return lines;
}

function askLine(nextQuestion: string | null): string {
  if (!nextQuestion) {
    return "Ask the single most useful question for closing the gap above, then stop and wait.";
  }
  // "Ask exactly this" WITHOUT the escape hatch is what produced a reply that
  // was nothing but the previous turn's question re-asked at a founder who had
  // just answered it. The question still may not be weakened or swapped for an
  // easier one — that is the gate's leverage — but it must not be asked twice.
  return `Unless the founder's latest message already answers it, ask exactly this, rephrased into your own voice if it reads awkwardly but not weakened and not swapped for an easier one:\n"${forPrompt(nextQuestion)}"\nThen stop and wait for the answer. If their latest message DOES answer it, acknowledge that specifically, say what it establishes, and ask the next thing this phase actually needs.`;
}

/**
 * WHAT TO SAY WHEN THE EVIDENCE CANNOT EXIST YET.
 *
 * The founder asked for this in as many words: "I am asking you to help me
 * build the instrument that produces the scores, and to pre-register the
 * thresholds before I run it." The gate had spent seven attempts asking for the
 * scores instead.
 *
 * This does NOT soften the refusal — the phase is still closed, and the block
 * above it still stands. It redirects the one question the interviewer is
 * allowed to ask, from a value nobody has measured to the method that would
 * measure it. Pre-registering the threshold is the load-bearing half: a
 * threshold fixed after the data arrives can always be read backwards into a
 * pass.
 */
const FIELDWORK_INSTRUCTION =
  "WHAT IS LEFT CANNOT BE ANSWERED FROM MEMORY. Every criterion still open needs field data that does not exist yet, so do NOT ask the founder to score, estimate, guess or 'ballpark' any of it, and do not accept a number they produce on the spot — a figure invented to clear this gate is the exact fabrication this phase exists to prevent, and you would be the one who asked for it. Help them build the instrument instead: the recruiting plan, the sample size, the questions asked verbatim, and the pass/fail threshold committed to BEFORE any data arrives. Treat a defined protocol with a pre-registered threshold as real progress and say so — it is not a pass, and you must still not advance the phase, but it is the work that makes a pass possible.";

/**
 * A CRITERION TARGET IS INTENT, NOT EVIDENCE.
 *
 * A founder can tag a message as answering one exit criterion. That tells the
 * interviewer what the message is FOR; it does not make the message adequate.
 * Read as "the founder says this closes it", the target would be a one-click way
 * to talk the interviewer into treating a criterion as settled.
 *
 * THIS PARAGRAPH ADDS ONLY WHAT THE TARGET CHANGES, and leaves everything else to
 * the text around it. How to acknowledge what a message establishes is already
 * said by the BLOCK paragraph and by `askLine`; restating that rule here, or
 * contradicting it, gives the model two instructions to choose between. What
 * the target adds is narrow: it is not evidence, it does not mean the message
 * answers the criterion, and only the gate decides whether a criterion is met.
 * That last part matters beyond tone — the judge (`lib/phases/gate.ts`) quotes
 * transcript text, assistant turns included, as evidence, so an interviewer
 * saying "that criterion is met" would hand the judge a quotable verdict. A gap
 * is safe to quote; a verdict is not.
 *
 * IT SETS NO QUESTION. The one question of the turn comes from `askLine`, which
 * may not be swapped for an easier one. A paragraph that said "ask about the
 * targeted criterion" would let a founder target an easy criterion and pull the
 * interviewer off the blocking question — the gate's leverage, given away by
 * a chip.
 *
 * ALREADY MET is a different line, not the same one with a caveat. Told to
 * name the part of the criterion still open, a model invents one for a
 * criterion the last verdict already scored `met`; so that case says so and
 * nothing more. (The verdict predates this message — `VERDICT_VINTAGE` — but a
 * criterion it counted as met is not reopened by the founder pointing at it.)
 *
 * An OFFLINE-ONLY criterion still open gets Incident 2's rule restated at the
 * point of use. Targeting a message as "my willingness-to-pay evidence" is
 * exactly where a founder is likeliest to type a number to clear the gate, and
 * the interviewer must not accept one produced on the spot.
 *
 * Placed immediately before `askLine` (or where it would go), so it conditions
 * the question that follows rather than replacing it.
 */
function targetLines(target: DirectiveTarget | null | undefined): string[] {
  if (!target) {
    return [];
  }
  if (target.alreadyMet) {
    return [
      "",
      `The founder marked their latest message as addressing the exit criterion "${target.title}". The last verdict already counted that criterion as met: do not reopen it, and do not invent a gap for it.`,
    ];
  }
  const description = target.description.trim().replace(TRAILING_STOP, "");
  const lines = [
    "",
    `The founder marked their latest message as addressing the exit criterion "${target.title}" (${description}). That mark is their intent, not evidence, and it does not mean the message answers the criterion. Only the gate decides whether a criterion is met, so never say this one is. If the message leaves part of this criterion open, name that part.`,
  ];
  if (target.closure === "offline-only") {
    lines.push(
      "",
      "This criterion needs field data: only a report of fieldwork already done (who, how many, when, in their own words) can go toward it. If the message is an estimate, a score or an opinion, say plainly that it cannot count and help plan how to collect it; never ask for or accept a number produced on the spot."
    );
  }
  return lines;
}

/**
 * A REQUEST FOR A FIELDWORK PLAN IS ANSWERED, NOT DEFLECTED.
 *
 * The gate card's "Plan how to find out" sends a fixed request for help
 * planning the evidence for one offline-only criterion. When the obstacle is
 * not `fieldwork-required` — some in-conversation criterion is also still open
 * — `FIELDWORK_INSTRUCTION` is not rendered, and `askLine` ("ask exactly this
 * ... Then stop") won outright: in QA the whole reply to that request was the
 * gate's question about a different criterion, and no plan.
 *
 * This paragraph does not change `askLine`; it puts one instruction before it.
 * It is MODEL-JUDGED: nothing here parses the founder's text, and the
 * paragraph only says what to do IF the latest message asks how to gather
 * evidence for one of the named criteria. It names them by title, from the
 * phase definition, so the model can recognise the request without being told
 * which message triggered it. Not rendered when the obstacle is already
 * `fieldwork-required` (`FIELDWORK_INSTRUCTION` covers that case in full) or
 * when no offline-only criterion is open.
 *
 * The plan's three parts and the ban on on-the-spot numbers are Incident 2's
 * rule, restated where it is used. Then the gate's question is asked as usual,
 * so the plan is an answer the founder asked for, not a way round the gate.
 */
function fieldworkPlanLines(
  state: PhaseGateState,
  openFieldworkTitles: readonly string[] | undefined,
  questionFollows: boolean
): string[] {
  if (
    !openFieldworkTitles ||
    openFieldworkTitles.length === 0 ||
    state.obstacle?.kind === "fieldwork-required"
  ) {
    return [];
  }
  const titles = openFieldworkTitles.map((t) => `"${t}"`).join(", ");
  const then = questionFollows
    ? "Then ask the question below as usual."
    : "Then carry on with this phase as usual.";
  return [
    "",
    `Open criteria that only fieldwork can close: ${titles}. If the founder's latest message asks how to gather evidence for one of them, answer that request first and concretely: who to recruit and how many, the questions to ask word for word, and the pass/fail threshold fixed before any data arrives. Never ask for or accept a number produced on the spot. ${then}`,
  ];
}

/**
 * A SUGGESTION IS SOMETHING TO ASK ABOUT, NOT SOMETHING TO BUILD ON.
 *
 * The fact block marks a suggested fact (`lib/phases/gate.ts::renderFacts`); this
 * tells the interviewer what to do about it. An interviewer that reads the
 * suggestion out and asks "is that right?" gets a "yes", which states nothing:
 * `lib/phases/extract.ts::reconcileFacts` does not accept it and the phase stays
 * closed. So the instruction is to ask openly, one fact at a time, and to name
 * the other way in, the facts screen.
 *
 * IT OUTLIVES THE SUGGESTION. The founder can delete it, and the transcript keeps
 * what was said about it, so the text never claims that one is still stored.
 *
 * A LATER PHASE GETS ANOTHER PARAGRAPH. It cannot record a phase-1 fact, neither
 * from the chat nor on the facts screen, so an order to ask would be repeated for
 * ever over an answer that is never kept. What still holds there is that only the
 * founder's own words are recorded (`./extract.ts::guardedKeys`).
 *
 * CONDITIONED ON THE LATEST MESSAGE, for the reason `VERDICT_VINTAGE` and
 * `askLine` give. The facts are read before the message being answered is
 * extracted, so on the turn the founder states one of them it is still listed
 * here, and an unconditional order would ask for what they just said.
 *
 * Rendered in every branch where the phase is still open, before the turn's one
 * question, which it conditions and does not replace.
 */
function suggestedFactLines(
  phase: PhaseDefinition,
  keys: readonly string[] | undefined
): string[] {
  const quoted = (list: readonly string[]) =>
    list.map((key) => `"${key}"`).join(", ");
  const here = (keys ?? []).filter((key) => phase.factKeys.includes(key));
  const elsewhere = (keys ?? []).filter((key) => !phase.factKeys.includes(key));
  const lines: string[] = [];
  if (here.length > 0) {
    lines.push(
      "",
      `Market idea finding suggested these facts from public posts, and the founder has not stated them: ${quoted(here)}. This list predates the message you are answering and has not seen it. A suggestion is not evidence and not the founder's view, whether it is still listed or was deleted, so never present one as settled. Unless the founder's latest message already states it, ask them to state each in their own words, from what they have seen or heard themselves, one per turn; if it does, say what it establishes and do not ask for that one again. Do not read a suggestion out and ask them to agree: a "yes" does not count, only their own statement does. They can also enter or correct it themselves on the project's Facts screen.`
    );
  }
  if (elsewhere.length > 0) {
    lines.push(
      "",
      `Market idea finding suggested these facts from public posts, and the founder has not stated them: ${quoted(elsewhere)}. This phase does not record them, so do not ask for them here and never present one as settled. Until they are established, this phase records only what the founder says in their own words: ask openly, and do not propose an answer for them to agree to, because a "yes" records nothing.`
    );
  }
  return lines;
}

function blockedDirective(
  state: PhaseGateState,
  { phase, target, openFieldworkTitles, suggestedFactKeys }: PhaseDirectiveInput
): string[] {
  const lines = [
    `${DIRECTIVE_HEADING} — as of last turn, BLOCKED on ${phaseLabel(phase)}.`,
    "",
    "The gate judged the conversation against this phase's exit criteria and refused to let the phase close.",
    "",
    VERDICT_VINTAGE,
  ];
  if (state.reason) {
    lines.push("", `Gate reason: ${forPrompt(state.reason)}`);
  }
  const gaps = gapLines(state.missing);
  if (gaps.length > 0) {
    lines.push("", ...gaps);
  }
  lines.push(
    "",
    "You must not move the founder on to the next phase, must not tell them this phase is complete, and must not write a summary that reads as though the work is done — the gate decides that, and it has not. If the gap above is still open, say plainly and without padding that the phase is not closed, name the gap that matters most, and say what would close it. If their latest message just closed it, say what it establishes instead of restating the gap."
  );
  if (state.obstacle?.kind === "fieldwork-required") {
    lines.push("", FIELDWORK_INSTRUCTION);
  }
  if (state.attemptCount >= REPEAT_ATTEMPT_THRESHOLD) {
    lines.push(
      "",
      `This phase has now been judged ${state.attemptCount} times and is still short. Do not re-ask the same question in the same words — that is a deadlock, not persistence. Name the criterion that is blocking, say explicitly that the phase cannot close without it, and offer one concrete way to get that evidence, or one way to reframe the problem so a different answer becomes possible.`
    );
  }
  lines.push(...suggestedFactLines(phase, suggestedFactKeys));
  lines.push(...targetLines(target));
  lines.push(...fieldworkPlanLines(state, openFieldworkTitles, true));
  lines.push("", askLine(state.nextQuestion));
  return lines;
}

function warnedDirective(
  state: PhaseGateState,
  { phase, target, openFieldworkTitles, suggestedFactKeys }: PhaseDirectiveInput
): string[] {
  const lines = [
    `${DIRECTIVE_HEADING} — as of last turn, ${phaseLabel(phase)} clears its blocking criteria but the gate flagged a weakness.`,
    "",
    VERDICT_VINTAGE,
  ];
  if (state.reason) {
    lines.push("", `Gate reason: ${forPrompt(state.reason)}`);
  }
  const gaps = gapLines(state.missing);
  if (gaps.length > 0) {
    lines.push("", ...gaps);
  }
  lines.push(
    "",
    "Keep working inside this phase and keep the conversation moving — this is not a refusal. State the weakness above once, in one sentence, the first time it is relevant, and do not treat it as closed. You still may not tell the founder the phase is complete; the gate decides that, not you."
  );
  lines.push(...suggestedFactLines(phase, suggestedFactKeys));
  lines.push(...targetLines(target));
  lines.push(
    ...fieldworkPlanLines(
      state,
      openFieldworkTitles,
      state.nextQuestion !== null
    )
  );
  if (state.nextQuestion) {
    lines.push("", askLine(state.nextQuestion));
  }
  return lines;
}

function passedDirective(input: PhaseDirectiveInput): string[] {
  const { phase, state, nextPhase, workflowComplete } = input;
  const lines = [`${DIRECTIVE_HEADING} — ${phaseLabel(phase)} has PASSED.`];
  if (state?.reason) {
    lines.push("", `Gate reason: ${forPrompt(state.reason)}`);
  }
  if (workflowComplete || !nextPhase) {
    lines.push(
      "",
      `All ${PHASE_COUNT} phases are complete. Say so in one sentence, state the single biggest remaining risk in the plan as it stands, and ask what the founder wants to work on. Do not restart the workflow and do not re-interrogate settled phases.`
    );
    return lines;
  }
  lines.push(
    "",
    `The founder now moves to ${phaseLabel(nextPhase)} — ${nextPhase.goal} Say in one sentence what phase ${phase.order} established, say in one sentence what this new phase decides, then ask the first question of the new phase. Do not relitigate phase ${phase.order}.`
  );
  return lines;
}

function openingDirective(input: PhaseDirectiveInput): string[] {
  const { phase, previousPhase, suggestedFactKeys } = input;
  if (previousPhase) {
    return [
      `${DIRECTIVE_HEADING} — ${phaseLabel(previousPhase)} is closed. The founder is now in ${phaseLabel(phase)}, which has not been judged yet.`,
      "",
      `Open it: one sentence on what phase ${previousPhase.order} established, one sentence on what this phase decides, then the first question of the brief above. Do not reopen phase ${previousPhase.order}.`,
      ...suggestedFactLines(phase, suggestedFactKeys),
    ];
  }
  return [
    `${DIRECTIVE_HEADING} — ${phaseLabel(phase)}. The gate has not judged this phase yet, so there is nothing to report back and nothing to refuse.`,
    "",
    "Work the brief above: ask one question at a time and wait for the answer. Do not claim the phase is complete and do not advance it — a separate gate decides that after each turn.",
    ...suggestedFactLines(phase, suggestedFactKeys),
  ];
}

/**
 * PURE. The whole point of the lane: turn the persisted verdict into the
 * instruction that shapes the next turn.
 *
 * Four branches, and each is reachable:
 *  - no verdict yet  → open the phase (turn 1, or the first turn of a new phase)
 *  - BLOCK           → refuse to advance, name the gap, ask the one question
 *  - WARN            → continue, but state the weakness once
 *  - PASS            → announce and move on, or finish the workflow
 *
 * The PASS branch is reached when the phase the founder is IN is passed, which
 * after a normal advance means the workflow is complete (the next phase becomes
 * current and has no verdict of its own). It is also the honest thing to render
 * if activation of the next phase ever failed, rather than silently re-blocking.
 */
export function buildPhaseDirective(input: PhaseDirectiveInput): string {
  const { state } = input;
  let lines: string[];
  if (state === null || state.decision === null) {
    lines = openingDirective(input);
  } else if (state.decision === "BLOCK") {
    lines = blockedDirective(state, input);
  } else if (state.decision === "WARN") {
    lines = warnedDirective(state, input);
  } else {
    lines = passedDirective(input);
  }
  return [...lines, "", STYLE_OVERRIDE].join("\n");
}

// ─────────────────────────────────────────────────────────────────────────────
// The assembled block.
// ─────────────────────────────────────────────────────────────────────────────

export type PhaseSystemBlockInput = {
  personaPrompt: string;
  phasePrompt: string;
  /** Pre-budgeted by lib/phases/context.ts. May be empty. */
  factBlock: string;
  directive: string;
};

export const PHASE_BLOCK_SEPARATOR = "\n\n---\n\n";

/**
 * PURE. Assembles the block that is appended to the chat system prompt.
 *
 * ORDER IS LOAD-BEARING. The directive goes LAST because the whole prompt is
 * base prompt → project instructions → this block, and the base prompt tells
 * the model to be long and to use tables. The refusal has to be the final word.
 *
 * Empty sections are dropped rather than rendered as empty headings — a missing
 * prompt file (loadPrompt degrades to "" instead of throwing) must not leave a
 * dangling separator that reads as a redacted instruction.
 */
export function buildPhaseSystemBlockText(
  input: PhaseSystemBlockInput
): string {
  return [
    input.personaPrompt,
    input.phasePrompt,
    input.factBlock,
    input.directive,
  ]
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .join(PHASE_BLOCK_SEPARATOR);
}
