import { notFound } from "next/navigation";
import { IdeaFindingScreen } from "@/components/idea-finding/idea-finding-screen";
import { config } from "@/lib/config";

/**
 * `/idea-finding`, "Find a problem" in the menu. There is no such page while
 * `features.ideaFinding` is off.
 *
 * Not a path `parseChatIdFromPathname` matches, so it classifies as
 * `passthrough` and ChatRouteHost renders it directly.
 */
export default function IdeaFindingPageRoute() {
  if (!config.features.ideaFinding) {
    notFound();
  }
  return <IdeaFindingScreen />;
}
