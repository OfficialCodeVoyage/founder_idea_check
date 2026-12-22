import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ScreenHeader, ScreenSkeleton } from "@/components/screen-frame";
import { getRequestSession } from "@/lib/request-session";
import { readLatestScan } from "./latest-scan";
import { ScanPanel } from "./scan-panel";

/**
 * Businesses for sale, for a founder who has no idea yet: type a market and see
 * what is on offer. The same search as `ProjectForSaleScreen`, with no project
 * behind it, and with "Test this business" on the results, because here a
 * listing can become the idea.
 *
 * Same shape as the project screens: a static frame with the private half
 * behind Suspense.
 */
export function ForSaleScreen() {
  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <Suspense fallback={<ScreenSkeleton />}>
        <ForSaleContent />
      </Suspense>
    </div>
  );
}

async function ForSaleContent() {
  const session = await getRequestSession();
  if (!session?.user) {
    redirect("/login");
  }

  const scan = await readLatestScan({
    projectId: null,
    userId: session.user.id,
  });

  return (
    <>
      <ScreenHeader title="Businesses for sale" />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <p className="max-w-2xl text-muted-foreground text-sm">
          No idea yet? Type a market, for example hotels, and see which
          businesses in it are for sale. A listing is a seller's advertisement,
          not evidence that people want what it sells.
        </p>
        <ScanPanel ideaText="" projectId={null} scan={scan} textHint={null} />
      </div>
    </>
  );
}
