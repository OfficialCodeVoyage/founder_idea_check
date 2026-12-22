import { SidebarTrigger } from "@/components/ui/sidebar";

/**
 * The header of a screen with a title and a scrolling body: both for-sale screens
 * and "Find a problem". Below the sidebar's own breakpoint the sidebar is a
 * drawer, so the button that opens it has to be on the page or a phone has no way
 * to leave.
 */
export function ScreenHeader({
  detail,
  title,
}: {
  detail?: string;
  title: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b px-4 py-3">
      <SidebarTrigger className="-ml-1.5 shrink-0 md:hidden" />
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
        <h1 className="min-w-0 break-words font-medium text-base">{title}</h1>
        {detail ? (
          <span className="text-muted-foreground text-xs">{detail}</span>
        ) : null}
      </div>
    </div>
  );
}

export function ScreenSkeleton() {
  return (
    <>
      <div className="flex shrink-0 flex-wrap items-baseline gap-2 border-b px-4 py-3">
        <div className="h-5 w-40 animate-pulse rounded bg-muted" />
        <div className="h-3 w-24 animate-pulse rounded bg-muted" />
      </div>
      <div className="min-h-0 flex-1 space-y-3 p-4">
        <div className="h-24 w-full animate-pulse rounded bg-muted/40" />
        <div className="h-9 w-80 max-w-full animate-pulse rounded bg-muted/40" />
        <div className="h-40 w-full animate-pulse rounded bg-muted/40" />
      </div>
    </>
  );
}
