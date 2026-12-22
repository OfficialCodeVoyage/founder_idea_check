"use client";

import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { InternalLink } from "@/components/internal-link";
import { SidebarMenuButton, useSidebar } from "@/components/ui/sidebar";

/**
 * The sidebar's way to a page of its own, such as `/for-sale`. A client
 * component, unlike the "Models" link beside it, because it marks itself as the
 * current page and closes the phone's drawer, and the drawer would otherwise stay
 * open over the page.
 */
export function SidebarPageButton({
  href,
  icon,
  label,
}: {
  href: string;
  icon: ReactNode;
  label: string;
}) {
  const { setOpenMobile } = useSidebar();
  const isActive = usePathname() === href;

  return (
    <SidebarMenuButton asChild isActive={isActive} tooltip={label}>
      <InternalLink
        aria-current={isActive ? "page" : undefined}
        // Collapsed, the sidebar shows the icon alone.
        aria-label={label}
        href={href}
        onNavigate={() => setOpenMobile(false)}
      >
        {icon}
        <span className="group-data-[collapsible=icon]:hidden">{label}</span>
      </InternalLink>
    </SidebarMenuButton>
  );
}
