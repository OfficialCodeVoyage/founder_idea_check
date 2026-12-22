import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import {
  ForSaleHeader,
  ForSaleSkeleton,
} from "@/components/listings/for-sale-frame";
import { readLatestScan } from "@/components/listings/latest-scan";
import { ScanPanel } from "@/components/listings/scan-panel";
import { getProjectFacts } from "@/lib/db/phase-queries";
import { getProjectById } from "@/lib/db/queries";
import { ideaTextFromFacts } from "@/lib/listings/idea-text";
import { getRequestSession } from "@/lib/request-session";

/**
 * The project's for-sale screen: could the founder buy this instead of building
 * it? The search starts from the project's facts and the founder can change it.
 *
 * NOTHING HERE IS EVIDENCE. A listing is a seller's advertisement, so nothing on
 * this screen is written to the facts or read by the gate.
 *
 * Same shape as ProjectSimulationScreen — a static frame with the private half
 * behind Suspense — for the same two reasons: everything below depends on who
 * is asking, and `params` must not be awaited above the boundary or the shared
 * App Shell gets tied to one project id.
 */
export function ProjectForSaleScreen({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return (
    <div className="flex h-dvh min-h-0 flex-col">
      <Suspense fallback={<ForSaleSkeleton />}>
        <ProjectForSaleContent params={params} />
      </Suspense>
    </div>
  );
}

async function ProjectForSaleContent({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const session = await getRequestSession();
  if (!session?.user) {
    redirect("/");
  }

  // An id that is no uuid names no project, and Postgres throws on it.
  const id = z.uuid().safeParse(projectId);
  const project = id.success ? await getProjectById({ id: id.data }) : null;
  // "No such project" and "not yours" are the same answer on purpose.
  if (!project || project.userId !== session.user.id) {
    notFound();
  }

  const [facts, scan] = await Promise.all([
    getProjectFacts({ projectId }),
    readLatestScan({ projectId, userId: project.userId }),
  ]);
  const ideaText = ideaTextFromFacts(facts);

  return (
    <>
      <ForSaleHeader detail="For sale" title={project.name} />
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
        <p className="max-w-2xl text-muted-foreground text-sm">
          Could you buy this instead of building it? A scan looks for businesses
          for sale that are close to your idea. A listing is a seller's
          advertisement, not evidence, so nothing here changes your facts or
          your phases.
        </p>
        <ScanPanel
          ideaText={ideaText}
          projectId={projectId}
          scan={scan}
          textHint={
            ideaText
              ? "Taken from this project's facts. Changing it here does not change them."
              : "This project has no facts yet about the problem, the customer or the solution, so describe the idea here."
          }
        />
      </div>
    </>
  );
}
