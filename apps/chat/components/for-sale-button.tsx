"use client";

import { Store } from "lucide-react";
import { usePathname } from "next/navigation";
import { InternalLink } from "@/components/internal-link";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";

/**
 * The sidebar's way to `/for-sale`. A client component, unlike the "Models" link
 * beside it, because it marks itself as the current page and closes the phone's
 * drawer, and the drawer would otherwise stay open over the page.
 */
export function ForSaleButton() {
  const { setOpenMobile } = useSidebar();
  const isActive = usePathname() === "/for-sale";

  return (
    <SidebarMenuButton
      asChild
      isActive={isActive}
      tooltip="Businesses for sale"
    >
      <InternalLink
        aria-current={isActive ? "page" : undefined}
        href="/for-sale"
        onNavigate={() => setOpenMobile(false)}
      >
        <Store className="size-4" />
        <span className="group-data-[collapsible=icon]:hidden">
          Businesses for sale
        </span>
      </InternalLink>
    </SidebarMenuButton>
  );
}
