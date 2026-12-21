"use client";

import { useRouter } from "next/navigation";
import { leaveIdeaDraft } from "@/components/chat/idea-draft";
import { Button } from "@/components/ui/button";

/**
 * Opens the home screen with the idea box filled in. It sends and spends
 * nothing: the founder reads the text there and presses Start.
 *
 * Never rendered for a marketplace that forbids AI use, since the text ends up
 * in a chat (`listing-row.tsx::TestBusiness`).
 */
export function TestBusinessButton({
  title,
  url,
}: {
  title: string;
  url: string;
}) {
  const router = useRouter();

  const openHome = () => {
    leaveIdeaDraft(
      `I'm considering buying "${title}" (${url}). Help me test whether people really have the problem it solves.`
    );
    router.push("/");
  };

  return (
    <Button
      aria-label={`Test this business: ${title}`}
      onClick={openHome}
      size="sm"
      type="button"
      variant="outline"
    >
      Test this business
    </Button>
  );
}
