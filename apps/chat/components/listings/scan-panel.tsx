import type { LatestScan } from "./latest-scan";
import { ScanForm } from "./scan-form";
import { ScanResults } from "./scan-results";

/**
 * The search and what the last scan found, for both for-sale screens.
 *
 * The results are drawn from the stored scan and not from the form, so they
 * stay on screen, with their own date and search text, while the next one runs.
 */
export function ScanPanel({
  ideaText,
  projectId,
  scan,
  textHint,
}: {
  /** What the project's facts say the idea is. Empty when they say nothing. */
  ideaText: string;
  /** Null outside a project. */
  projectId: string | null;
  scan: LatestScan;
  textHint: string | null;
}) {
  const last = scan.kind === "read" ? scan : null;

  return (
    <>
      <ScanForm
        lastScan={
          last ? { id: last.id, shown: last.result.listings.length } : null
        }
        projectId={projectId}
        start={{
          maxPriceUsd: last?.result.search.maxPriceUsd ?? null,
          minAnnualProfitUsd: last?.result.search.minAnnualProfitUsd ?? null,
          text: ideaText || (last?.result.search.text ?? ""),
        }}
        textHint={textHint}
      />
      {last ? (
        <ScanResults
          canTest={projectId === null}
          createdAt={last.createdAt}
          result={last.result}
        />
      ) : (
        <p className="text-muted-foreground text-sm">
          {scan.kind === "unreadable"
            ? "Your last scan was saved but can no longer be read. Scan again for a new one."
            : "No scan yet. What a scan finds is kept here, with the marketplaces it could and could not search."}
        </p>
      )}
    </>
  );
}
