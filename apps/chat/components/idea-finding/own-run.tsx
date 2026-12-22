"use client";

import {
  createContext,
  type ReactNode,
  useContext,
  useMemo,
  useState,
} from "react";

/** The run this page started and is still waiting for. */
type OwnRun = { market: string; startedAt: number };

type OwnRunState = {
  own: OwnRun | null;
  setOwn: (own: OwnRun | null) => void;
};

const OwnRunContext = createContext<OwnRunState | undefined>(undefined);

/**
 * WHAT THE PAGE'S OWN RUN HOLDS UP. Next.js sends a tab's server actions, and a
 * `router.refresh()`, one after another, so until the run is answered, minutes
 * later, any other action on this page only waits behind it. The form knows of the
 * run; `delete-run-button.tsx` has to.
 *
 * Leaving the page ends the waiting: a navigation goes first, and what is pressed
 * on the next page is sent at once.
 */
export function OwnRunProvider({ children }: { children: ReactNode }) {
  const [own, setOwn] = useState<OwnRun | null>(null);
  const value = useMemo(() => ({ own, setOwn }), [own]);
  return (
    <OwnRunContext.Provider value={value}>{children}</OwnRunContext.Provider>
  );
}

export function useOwnRun(): OwnRunState {
  const context = useContext(OwnRunContext);
  if (context === undefined) {
    throw new Error("useOwnRun must be used within an OwnRunProvider");
  }
  return context;
}
