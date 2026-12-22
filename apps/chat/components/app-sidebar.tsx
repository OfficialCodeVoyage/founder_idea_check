import { Cpu, MessageSquareQuote, Store } from "lucide-react";
import { InternalLink } from "@/components/internal-link";
import { NewChatButton } from "@/components/new-chat-button";
import { SearchChatsButton } from "@/components/search-chats";
import { SidebarPageButton } from "@/components/sidebar-page-button";
import { SidebarTopRow } from "@/components/sidebar-top-row";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { config } from "@/lib/config";
import { AppSidebarHistoryConditional } from "./app-sidebar-history-conditional";
import { SidebarUserNav } from "./sidebar-user-nav";

export function AppSidebar() {
  return (
    <Sidebar
      className="grid max-h-dvh grid-rows-[auto_1fr_auto] group-data-[side=left]:border-r-0"
      collapsible="icon"
    >
      <SidebarHeader className="shrink-0">
        <SidebarMenu>
          <div className="flex flex-row items-center justify-between">
            <SidebarTopRow />
          </div>

          <NewChatButton />

          <SidebarMenuItem>
            <SearchChatsButton />
          </SidebarMenuItem>
          {config.features.ideaFinding ? (
            <SidebarMenuItem>
              <SidebarPageButton
                href="/idea-finding"
                icon={<MessageSquareQuote className="size-4" />}
                label="Find a problem"
              />
            </SidebarMenuItem>
          ) : null}
          <SidebarMenuItem>
            <SidebarPageButton
              href="/for-sale"
              icon={<Store className="size-4" />}
              label="Businesses for sale"
            />
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton asChild tooltip="Models">
              <InternalLink href="/settings/models">
                <Cpu className="size-4" />
                <span className="group-data-[collapsible=icon]:hidden">
                  Models
                </span>
              </InternalLink>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarSeparator />
      <ScrollArea className="relative flex-1 overflow-y-auto">
        <SidebarContent className="max-w-(--sidebar-width) pr-2">
          <AppSidebarHistoryConditional />
        </SidebarContent>
      </ScrollArea>
      <SidebarSeparator />
      <SidebarFooter>
        <SidebarUserNav />
      </SidebarFooter>
    </Sidebar>
  );
}
