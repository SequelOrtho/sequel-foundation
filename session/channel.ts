import { SESSION_CHANNEL } from "./policy";

// Cross-tab "this hub signed out" signal (BroadcastChannel; silently absent
// where unsupported). The tab that signs out marks itself so its own
// SessionWatch does not flash the signed-out dialog while the page navigates.

export type SessionMessage = { type: "signed-out" };

//
// The mark lapses. A sign-out normally replaces the page within seconds; a page
// still here a minute later is not leaving (the browser's Stop button), and a
// mark that never cleared would keep this tab from ever showing the signed-out
// screen again (v0.53.4).

/** How long after Sign Out was sent the page may still be on its way out. */
export const SIGN_OUT_LEAVE_MS = 60_000;

let signingOutAt: number | null = null;

export function isSigningOutHere(): boolean {
  return signingOutAt !== null && Date.now() - signingOutAt < SIGN_OUT_LEAVE_MS;
}

export function announceSignOut(): void {
  signingOutAt = Date.now();
  try {
    const channel = new BroadcastChannel(SESSION_CHANNEL);
    channel.postMessage({ type: "signed-out" } satisfies SessionMessage);
    channel.close();
  } catch {
    // No BroadcastChannel (old browser, test env): other tabs find out on focus.
  }
}

/** Test-only: forget that this page sent a sign-out. */
export function resetSigningOutForTests(): void {
  signingOutAt = null;
}

export function onSessionMessage(handler: (msg: SessionMessage) => void): () => void {
  let channel: BroadcastChannel | null = null;
  try {
    channel = new BroadcastChannel(SESSION_CHANNEL);
  } catch {
    return () => {};
  }
  channel.onmessage = (event: MessageEvent) => {
    const data = event.data as Partial<SessionMessage> | null;
    if (data && data.type === "signed-out") handler({ type: "signed-out" });
  };
  return () => channel?.close();
}
