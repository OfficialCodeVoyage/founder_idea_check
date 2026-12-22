-- HAND-WRITTEN. drizzle-kit generated this CHECK; it is rewritten here because a
-- generated CHECK is never trusted (Incident 9), and it is guarded so this also
-- runs on a database that `push` already changed (same posture as 0052 to 0055).
--
-- ProjectFact.origin gets a third value, 'idea-finding': market idea finding
-- suggested the fact from public posts, and nobody on the project has said it.
-- The gate must never count such a fact (ADR-0007). The column is a plain
-- varchar, so until now nothing in the database limited its values: a misspelt
-- origin would have been stored, and a reader that knows only the listed ones
-- would have had to guess whether it was evidence.
--
-- The list spells FACT_ORIGINS (lib/phases/types.ts) in SQL. Every existing row
-- is 'extracted' or 'founder', so the constraint validates without a backfill.
-- ProjectFact_origin_coherent (0053) still holds: a suggestion has no
-- correction time.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'ProjectFact_origin_known' AND conrelid = '"ProjectFact"'::regclass) THEN
    ALTER TABLE "ProjectFact" ADD CONSTRAINT "ProjectFact_origin_known" CHECK ("ProjectFact"."origin" IN ('extracted', 'founder', 'idea-finding'));
  END IF;
END $$;
