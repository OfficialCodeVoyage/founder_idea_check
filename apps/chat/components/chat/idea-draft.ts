/**
 * A TEXT FOR THE HOME SCREEN'S IDEA BOX, left by another screen on its way there.
 *
 * In memory and never in the URL, on purpose: a link that fills the box could be
 * sent by anyone, and the founder would be one key away from starting a paid
 * test with a stranger's words.
 *
 * Taken once: `idea-start.tsx` clears it when it has shown it, and
 * `app/(chat)/chat-route-host.tsx` when the founder ends up somewhere else.
 *
 * Written only from a click handler, so on the server, where this module is
 * shared by every request, it stays empty.
 */
let draft = "";

export function leaveIdeaDraft(text: string) {
  draft = text;
}

/** Reads without clearing, because React may run a state initializer twice. */
export function readIdeaDraft(): string {
  return draft;
}

export function clearIdeaDraft() {
  draft = "";
}
