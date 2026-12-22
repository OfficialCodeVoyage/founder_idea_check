"use client";

import { memo } from "react";
import { Button } from "@/components/ui/button";
import { EXAMPLE_IDEAS } from "@/lib/example-ideas";
import { cn } from "@/lib/utils";

function PureSuggestedActions({
  className,
  disabled,
  onPick,
}: {
  className?: string;
  disabled?: boolean;
  onPick: (text: string) => void;
}) {
  return (
    <div
      className={cn("flex flex-wrap items-center gap-2", className)}
      data-testid="suggested-actions"
    >
      <span className="text-muted-foreground text-sm">For example:</span>
      {EXAMPLE_IDEAS.map((idea) => (
        <Button
          className="h-auto min-h-8 whitespace-normal rounded-full px-3 py-1 text-left font-normal"
          disabled={disabled}
          key={idea.label}
          onClick={() => onPick(idea.text)}
          size="sm"
          title={idea.text}
          type="button"
          variant="outline"
        >
          {idea.label}
        </Button>
      ))}
    </div>
  );
}

export const SuggestedActions = memo(PureSuggestedActions);
