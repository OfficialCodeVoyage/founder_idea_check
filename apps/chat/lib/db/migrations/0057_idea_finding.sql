-- HAND-WRITTEN. drizzle-kit generated these statements; the file is rewritten
-- here because a generated CHECK is never trusted (Incident 9), and every
-- statement is guarded so this also runs on a database that `push` already
-- changed (same posture as 0052 to 0056).
--
-- Market idea finding stores one row per run and one per problem candidate it
-- ranked. Neither is ever evidence. `result` and `quotes` are parsed on read
-- (lib/idea-finding/types.ts), so their shape is not the database's job, except
-- that a candidate needs three quotes.
--
-- "Project"."startedFromSuggestion" marks a project that was created by picking
-- a candidate. Its first two facts are suggestions, and the mark keeps the
-- assistant from turning them into facts later (ADR-0007). It is a column on the
-- project because deleting the run deletes the candidate that points at it. Every
-- existing project gets false: until now nothing could write a suggestion.
--
-- The CHECKs are added on their own, after the tables, so that each is guarded
-- by name and is not lost when CREATE TABLE IF NOT EXISTS skips a table that
-- exists.
ALTER TABLE "Project" ADD COLUMN IF NOT EXISTS "startedFromSuggestion" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "IdeaFindingRun" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"userId" text NOT NULL,
	"market" text NOT NULL,
	"result" jsonb NOT NULL,
	"spentCents" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ProblemCandidate" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"runId" uuid NOT NULL,
	"rank" integer NOT NULL,
	"problemStatement" text NOT NULL,
	"targetUser" text NOT NULL,
	"quotes" jsonb NOT NULL,
	"frequency" integer NOT NULL,
	"intensity" integer NOT NULL,
	"workarounds" integer NOT NULL,
	"wtp" integer NOT NULL,
	"rubricScore" integer NOT NULL,
	"distinctThreads" integer NOT NULL,
	"distinctCommunities" integer NOT NULL,
	"pickedProjectId" uuid
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IdeaFindingRun_market_length' AND conrelid = '"IdeaFindingRun"'::regclass) THEN
    ALTER TABLE "IdeaFindingRun" ADD CONSTRAINT "IdeaFindingRun_market_length" CHECK (char_length("IdeaFindingRun"."market") BETWEEN 1 AND 200);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IdeaFindingRun_spent_not_negative' AND conrelid = '"IdeaFindingRun"'::regclass) THEN
    ALTER TABLE "IdeaFindingRun" ADD CONSTRAINT "IdeaFindingRun_spent_not_negative" CHECK ("IdeaFindingRun"."spentCents" >= 0);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemCandidate_rank_range' AND conrelid = '"ProblemCandidate"'::regclass) THEN
    ALTER TABLE "ProblemCandidate" ADD CONSTRAINT "ProblemCandidate_rank_range" CHECK ("ProblemCandidate"."rank" BETWEEN 1 AND 10);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemCandidate_quotes_enough' AND conrelid = '"ProblemCandidate"'::regclass) THEN
    ALTER TABLE "ProblemCandidate" ADD CONSTRAINT "ProblemCandidate_quotes_enough" CHECK (CASE WHEN jsonb_typeof("ProblemCandidate"."quotes") = 'array' THEN jsonb_array_length("ProblemCandidate"."quotes") >= 3 ELSE false END);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemCandidate_levels_range' AND conrelid = '"ProblemCandidate"'::regclass) THEN
    ALTER TABLE "ProblemCandidate" ADD CONSTRAINT "ProblemCandidate_levels_range" CHECK ("ProblemCandidate"."frequency" BETWEEN 1 AND 5
          AND "ProblemCandidate"."intensity" BETWEEN 1 AND 5
          AND "ProblemCandidate"."workarounds" BETWEEN 1 AND 5
          AND "ProblemCandidate"."wtp" BETWEEN 1 AND 5);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemCandidate_score_is_product' AND conrelid = '"ProblemCandidate"'::regclass) THEN
    ALTER TABLE "ProblemCandidate" ADD CONSTRAINT "ProblemCandidate_score_is_product" CHECK ("ProblemCandidate"."rubricScore" = "ProblemCandidate"."frequency" * "ProblemCandidate"."intensity" * "ProblemCandidate"."workarounds" * "ProblemCandidate"."wtp");
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'IdeaFindingRun_userId_user_id_fk' AND conrelid = '"IdeaFindingRun"'::regclass) THEN
    ALTER TABLE "IdeaFindingRun" ADD CONSTRAINT "IdeaFindingRun_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemCandidate_runId_IdeaFindingRun_id_fk' AND conrelid = '"ProblemCandidate"'::regclass) THEN
    ALTER TABLE "ProblemCandidate" ADD CONSTRAINT "ProblemCandidate_runId_IdeaFindingRun_id_fk" FOREIGN KEY ("runId") REFERENCES "public"."IdeaFindingRun"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProblemCandidate_pickedProjectId_Project_id_fk' AND conrelid = '"ProblemCandidate"'::regclass) THEN
    ALTER TABLE "ProblemCandidate" ADD CONSTRAINT "ProblemCandidate_pickedProjectId_Project_id_fk" FOREIGN KEY ("pickedProjectId") REFERENCES "public"."Project"("id") ON DELETE set null ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "IdeaFindingRun_user_created_idx" ON "IdeaFindingRun" USING btree ("userId","createdAt");--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "ProblemCandidate_run_rank_unique" ON "ProblemCandidate" USING btree ("runId","rank");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ProblemCandidate_picked_project_idx" ON "ProblemCandidate" USING btree ("pickedProjectId");
