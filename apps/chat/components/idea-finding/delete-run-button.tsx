"use client";

import { Trash2 } from "lucide-react";
import { useId, useState, useTransition } from "react";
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
import { Spinner } from "@/components/ui/spinner";
import { useOwnRun } from "./own-run";

/**
 * Deletes the run on screen after a confirmation that says what goes and what
 * stays. The page then shows the run before it, if there is one, so every run
 * can be deleted from here, the newest first.
 *
 * NOT WHILE THIS PAGE'S OWN RUN GOES ON. The delete would only wait behind it, for
 * minutes, with a dialog that seems to hang (`own-run.tsx::OwnRunProvider`).
 */
export function DeleteRunButton({ runId }: { runId: string }) {
  const [isOpen, setIsOpen] = useState(false);
  const [isDeleting, startTransition] = useTransition();
  const { own } = useOwnRun();
  const waitId = useId();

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

  // Closing it does not stop a delete that was sent, so it stays open and says so.
  const changeOpen = (next: boolean) => {
    if (!isDeleting) {
      setIsOpen(next);
    }
  };

  return (
    <AlertDialog onOpenChange={changeOpen} open={isOpen}>
      <div className="flex flex-col items-start sm:items-end">
        <AlertDialogTrigger asChild>
          {/* On a phone it stands under the heading, so its text lines up there. */}
          <Button
            aria-describedby={own ? waitId : undefined}
            className="shrink-0 max-sm:-ms-2.5"
            disabled={own !== null}
            size="sm"
            type="button"
            variant="ghost"
          >
            <Trash2 aria-hidden className="size-4" />
            Delete this run
          </Button>
        </AlertDialogTrigger>
        {own ? (
          <p className="text-muted-foreground text-xs" id={waitId}>
            You can delete it when the new run has ended.
          </p>
        ) : null}
      </div>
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
            {isDeleting ? <Spinner /> : null}
            {isDeleting ? "Deleting" : "Delete the run"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
