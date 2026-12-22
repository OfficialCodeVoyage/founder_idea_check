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
  text,
  title,
}: {
  /** `lib/listings/business-test-text.ts::businessTestText`, made on the server. */
  text: string;
  title: string;
}) {
  const router = useRouter();

  const openHome = () => {
    leaveIdeaDraft({ pick: null, text });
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
