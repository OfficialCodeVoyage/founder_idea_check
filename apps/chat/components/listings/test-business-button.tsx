"use client";

import { useRouter } from "next/navigation";
import { leaveIdeaDraft } from "@/components/chat/idea-draft";
import { Button } from "@/components/ui/button";
import { businessTestText } from "@/lib/listings/business-test-text";
import type { MatchedListing } from "@/lib/listings/types";

/**
 * Opens the home screen with the idea box filled in. It sends and spends
 * nothing: the founder reads the text there and presses Start.
 *
 * Never rendered for a marketplace that forbids AI use, since the text ends up
 * in a chat (`listing-row.tsx::TestBusiness`).
 */
export function TestBusinessButton({ listing }: { listing: MatchedListing }) {
  const router = useRouter();

  const openHome = () => {
    leaveIdeaDraft(businessTestText(listing));
    router.push("/");
  };

  return (
    <Button
      aria-label={`Test this business: ${listing.title}`}
      onClick={openHome}
      size="sm"
      type="button"
      variant="outline"
    >
      Test this business
    </Button>
  );
}
