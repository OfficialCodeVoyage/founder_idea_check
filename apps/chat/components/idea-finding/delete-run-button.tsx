"use client";

import { Trash2 } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { deleteProblemRun } from "@/app/actions/problem-candidates";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/**
 * Deletes the run on screen after a confirmation that says what goes and what
 * stays. The page then shows the run before it, if there is one, so every run
 * can be deleted from here, the newest first.
 */
export function DeleteRunButton({ runId }: { runId: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isDeleting, startTransition] = useTransition();

  const remove = () => {
    startTransition(async () => {
      try {
        const { status } = await deleteProblemRun({ runId });
        if (status === "unauthorized") {
          toast.error("You are signed out. Sign in, then delete the run.");
          return;
        }
        setIsOpen(false);
        toast.success(
          status === "deleted" ? "Run deleted" : "This run was deleted before"
        );
      } catch {
        toast.error("The run could not be deleted. Try again.");
      }
    });
  };

  return (
    <AlertDialog onOpenChange={setIsOpen} open={isOpen}>
      <AlertDialogTrigger asChild>
        {/* On a phone it stands under the heading, so its text lines up there. */}
        <Button
          className="shrink-0 max-sm:-ms-2.5"
          size="sm"
          type="button"
          variant="ghost"
        >
          <Trash2 aria-hidden className="size-4" />
          Delete this run
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Delete this run?</AlertDialogTitle>
          <AlertDialogDescription>
            Its ranking and every quote it kept are deleted for good. Projects
            you started from it stay. In them the suggested problem stays marked
            as a suggestion, and only your own words count.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Keep it</AlertDialogCancel>
          <Button
            disabled={isDeleting}
            onClick={remove}
            type="button"
            variant="destructive"
          >
            Delete the run
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
