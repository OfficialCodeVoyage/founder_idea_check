-- HAND-WRITTEN. drizzle-kit generated this table; the file is rewritten here
-- because a generated CHECK is never trusted (Incident 9), and every statement
-- is guarded so this also runs on a database that `push` already changed (same
-- posture as 0052 to 0054).
--
-- One row is one scan of the marketplaces of businesses for sale that are close
-- to a founder's idea. A scan is never evidence: nothing copies a listing into
-- ProjectFact.
--
-- `projectId` is NULL for a scan from the main menu, outside any project.
-- `result` is parsed on read (ListingScanResultSchema in lib/listings/types.ts),
-- so its shape is not the database's job.
--
-- The CHECK is added on its own, after the table, so that it is guarded by name
-- and is not lost when CREATE TABLE IF NOT EXISTS skips a table that exists.
CREATE TABLE IF NOT EXISTS "ListingScan" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"userId" text NOT NULL,
	"projectId" uuid,
	"result" jsonb NOT NULL,
	"spentCents" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ListingScan_spent_not_negative' AND conrelid = '"ListingScan"'::regclass) THEN
    ALTER TABLE "ListingScan" ADD CONSTRAINT "ListingScan_spent_not_negative" CHECK ("ListingScan"."spentCents" >= 0);
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ListingScan_userId_user_id_fk' AND conrelid = '"ListingScan"'::regclass) THEN
    ALTER TABLE "ListingScan" ADD CONSTRAINT "ListingScan_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ListingScan_projectId_Project_id_fk' AND conrelid = '"ListingScan"'::regclass) THEN
    ALTER TABLE "ListingScan" ADD CONSTRAINT "ListingScan_projectId_Project_id_fk" FOREIGN KEY ("projectId") REFERENCES "public"."Project"("id") ON DELETE cascade ON UPDATE no action;
  END IF;
END $$;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ListingScan_user_project_created_idx" ON "ListingScan" USING btree ("userId","projectId","createdAt");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "ListingScan_project_id_idx" ON "ListingScan" USING btree ("projectId");
