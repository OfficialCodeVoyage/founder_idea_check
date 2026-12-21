import { ProjectForSaleScreen } from "@/components/project/project-for-sale-screen";

/**
 * `/project/:id/for-sale`.
 *
 * Like the canvas route, this path is not one `parseChatIdFromPathname` matches,
 * so it classifies as `passthrough` and ChatRouteHost renders it directly
 * instead of burying it in `<div hidden>`.
 *
 * `params` is passed down unawaited so the App Shell stays shared across links.
 */
export default function ProjectForSalePageRoute({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  return <ProjectForSaleScreen params={params} />;
}
