"use client";

import { useRouter } from "next/navigation";
import { leaveIdeaDraft } from "@/components/chat/idea-draft";
import { Button } from "@/components/ui/button";
import { PICK_TEXT } from "@/lib/idea-finding/pick-text";

/**
 * Opens the home screen with the idea box filled in and the pick behind it. It
 * creates, sends and spends nothing: the founder reads the text there and presses
 * Start (`components/chat/use-start-idea-test.ts`).
 */
export function PickProblemButton({
  candidateId,
  projectName,
  statement,
}: {
  candidateId: string;
  /** `lib/idea-name.ts::pickedProjectName`, made on the server. */
  projectName: string;
  /** For a screen reader, which meets the same button on every card. */
  statement: string;
}) {
  const router = useRouter();

  const openHome = () => {
    leaveIdeaDraft({ pick: { candidateId, projectName }, text: PICK_TEXT });
    router.push("/");
  };

  return (
    <Button
      aria-label={`Pick this problem: ${statement}`}
      onClick={openHome}
      size="sm"
      type="button"
      variant="outline"
    >
      Pick this problem
    </Button>
  );
}
