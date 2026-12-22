import { z } from "zod";
import { MAX_EXTRACTED_VALUE } from "@/lib/phases/types";
import type { SignalSourceId } from "@/lib/signals/types";
import { oneLine } from "@/lib/utils/one-line";
import { LaneReportSchema } from "@/tools/platform/research-updates-schema";

/**
 * Vocabulary for MARKET IDEA FINDING: a founder names a market, and a run reads
 * public posts and proposes problems worth testing
 * (docs/specs/market-idea-finding.md).
 *
 * NOTHING HERE IS EVIDENCE. The gate judge, the extractor and the interviewer
 * never read a run or a candidate. A picked candidate reaches a project as two
 * facts marked as suggestions, which never count (ADR-0007).
 *
 * These are the STORED shapes. They are schemas and not bare types because a run
 * is read back from jsonb: a stored value is parsed, never cast
 * (`lib/db/idea-finding-queries.ts`). What a model answers is not trusted and
 * needs schemas of its own. Pure: no model, no database, no clock.
 */

/** The sources a run reads. Both name the thread an item belongs to. */
export const IDEA_FINDING_SOURCE_IDS = [
  "hackernews",
  "arctic-shift",
] as const satisfies readonly SignalSourceId[];

/**
 * The four questions of `prompts/persona/problem-validation-rubric.md`, each
 * answered 1 to 5. Also the names of the columns on `ProblemCandidate`.
 */
export const RUBRIC_DIMENSIONS = [
  "frequency",
  "intensity",
  "workarounds",
  "wtp",
] as const;

export type RubricDimension = (typeof RUBRIC_DIMENSIONS)[number];

/** Who wrote a post, as far as the post itself says. */
export const SPEAKERS = [
  "works-in-market",
  "customer",
  "vendor",
  "unclear",
] as const;

export const MIN_QUOTE_CHARS = 20;
export const MAX_QUOTE_CHARS = 300;
/** Also in the database: `ProblemCandidate_quotes_enough`. */
export const MIN_CANDIDATE_QUOTES = 3;
/** Also in the database: `ProblemCandidate_rank_range`. */
export const MAX_CANDIDATES = 10;
/** Also in the database: `IdeaFindingRun_market_length`. */
export const MAX_MARKET_CHARS = 200;

const LevelSchema = z.number().int().min(1).max(5);

/**
 * What one post shows about each rubric question. ABSENT means the post does not
 * show it. Never 1 for that: 1 is an answer ("rarely"), and it would pull the
 * median down.
 */
const RubricLevelsSchema = z.object({
  frequency: LevelSchema.optional(),
  intensity: LevelSchema.optional(),
  workarounds: LevelSchema.optional(),
  wtp: LevelSchema.optional(),
} satisfies Record<RubricDimension, z.ZodType>);

/** Where a public text stands. The same fields on a signal and on its quotes. */
export const PublicTextSchema = z.object({
  sourceId: z.enum(IDEA_FINDING_SOURCE_IDS),
  /**
   * The conversation it belongs to (`DemandSignal.threadId`). REQUIRED, although
   * it is optional on a signal: without it two comments of one conversation
   * would count as two people in two places. An item that names no thread cannot
   * be quoted.
   */
  threadId: z.string().min(1),
  /** The subreddit's name without "r/". Null on Hacker News, one community. */
  community: z.string().min(1).nullable(),
  /** The permalink, taken from the signal and never from a model. */
  url: z.url({ protocol: /^https?$/ }),
  /** ISO 8601, or null when the source gives no date. */
  publishedAt: z.string().nullable(),
});

/**
 * One post or comment that a candidate quotes, kept on the run so that the
 * quote check can be done again on what was read. Its quotes are found by `url`.
 *
 * NO AUTHOR, for the reason `DemandSignal` has none.
 */
const QuotedSignalSchema = PublicTextSchema.extend({
  /**
   * `post` covers a Hacker News story. The quote check needs it: the title of a
   * comment is its thread's or its community's name, not the author's words.
   */
  kind: z.enum(["post", "comment"]),
  title: z.string().min(1),
  /** The text as fetched. May be empty for a post that is only a title. */
  snippet: z.string(),
});

export type QuotedSignal = z.infer<typeof QuotedSignalSchema>;

/** A sentence that was found, word for word, in the signal at `url`. */
const VerifiedQuoteSchema = PublicTextSchema.extend({
  text: z.string().min(MIN_QUOTE_CHARS).max(MAX_QUOTE_CHARS),
  speaker: z.enum(SPEAKERS),
  levels: RubricLevelsSchema,
});

export type VerifiedQuote = z.infer<typeof VerifiedQuoteSchema>;

/**
 * A statement that becomes a fact of a picked project. A model writes it from
 * strangers' posts, and it is printed into fact lists where a line is a fact, so
 * line breaks and control characters become spaces before anything stores it.
 */
const StatementSchema = z
  .string()
  .transform(oneLine)
  .pipe(z.string().min(1).max(MAX_EXTRACTED_VALUE));

/** One ranked problem, as a run hands it over to be stored. */
export const ProblemCandidateSchema = z.object({
  /** 1 is the strongest. Unique in its run. */
  rank: z.number().int().min(1).max(MAX_CANDIDATES),
  /** Becomes the `problem_statement` fact of a picked project. */
  problemStatement: StatementSchema,
  /** Becomes its `target_user` fact. */
  targetUser: StatementSchema,
  quotes: z.array(VerifiedQuoteSchema).min(MIN_CANDIDATE_QUOTES),
  frequency: LevelSchema,
  intensity: LevelSchema,
  workarounds: LevelSchema,
  wtp: LevelSchema,
  /** The product of the four. The database refuses any other number. */
  rubricScore: z.number().int(),
  distinctThreads: z.number().int().positive(),
  distinctCommunities: z.number().int().positive(),
});

export type ProblemCandidate = z.infer<typeof ProblemCandidateSchema>;

/**
 * What became of one proposed community. Arms and not a count, because "nobody
 * there talks about it" and "we could not look" send a founder in opposite
 * directions. Every `detail` is a whole sentence, shown as it is.
 */
const CommunityOutcomeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("read"),
    /** Items returned. 0 means it was read and had none. */
    signals: z.number().int().nonnegative(),
    /** Set when part of it could not be read (posts came, comments did not). */
    note: z.string().min(1).nullable(),
  }),
  /** It is real, and reading it failed. */
  z.object({ kind: z.literal("failed"), detail: z.string().min(1) }),
  /** Not worth reading: no such community, adults only, or too small. */
  z.object({ kind: z.literal("dropped"), detail: z.string().min(1) }),
  /** The archive did not say whether it is real. */
  z.object({ kind: z.literal("unanswered"), detail: z.string().min(1) }),
  /** It is real, and the run stopped before it: out of time, or over the cap. */
  z.object({ kind: z.literal("not-reached"), detail: z.string().min(1) }),
]);

const CheckedCommunitySchema = z.object({
  /** Without "r/". */
  name: z.string().min(1),
  /** Null when the archive did not say. Never 0 for that. */
  subscribers: z.number().int().nonnegative().nullable(),
  outcome: CommunityOutcomeSchema,
});

export type CheckedCommunity = z.infer<typeof CheckedCommunitySchema>;

/** What the run set out to read. `communities` on the result says what it did. */
const IdeaFindingPlanSchema = z.object({
  /** Who works in the market: "night auditor". */
  roles: z.array(z.string().min(1)),
  /** What they would complain about: "night audit takes hours". */
  painQueries: z.array(z.string().min(1)),
  /** Subreddits as the model proposed them, before any check. */
  subreddits: z.array(z.string().min(1)),
});

export type IdeaFindingPlan = z.infer<typeof IdeaFindingPlanSchema>;

/** Everything a run stores beside its candidates (`IdeaFindingRun.result`). */
export const IdeaFindingResultSchema = z.object({
  plan: IdeaFindingPlanSchema,
  communities: z.array(CheckedCommunitySchema),
  /** From `describeLanes`: one line per source, also for one that was off. */
  lanes: z.array(LaneReportSchema),
  /** Only what a candidate quotes. Everything else that was read is not kept. */
  quotedSignals: z.array(QuotedSignalSchema),
  /**
   * Items that were fetched and not read, because a run reads only so many: the
   * newest of each source, and of those the closest to what was searched for.
   */
  leftOut: z.number().int().nonnegative(),
  /**
   * What the run missed and neither a lane nor a community says: searches that
   * failed beside others that answered, posts whose AI call failed. Whole
   * sentences for the founder, empty when nothing was missed.
   */
  gaps: z.array(z.string().min(1)),
  /** Why there are fewer candidates than usual, for the founder. Else null. */
  thinReason: z.string().min(1).nullable(),
});

export type IdeaFindingResult = z.infer<typeof IdeaFindingResultSchema>;
