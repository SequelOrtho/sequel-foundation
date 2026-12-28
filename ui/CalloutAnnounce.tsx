"use client";

import { Fragment, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

// The late reveal behind `<Callout announce>` (v0.58.7; an engineering choice,
// not an owner ruling). A live region that is inserted already filled is often
// not read by a screen reader (ui/Toast.tsx says the same of the toast chip),
// and a Callout is always inserted filled. With `announce`, a Callout that
// appears on a page already on screen is drawn at once, words and all, but for
// a moment its words are hidden from assistive technology; they are then put
// in again as new nodes, which is the change a live region reports. Nothing
// moves on screen: the hidden copy and the one that replaces it are the same
// markup in the same place.
//
// A Callout that came with the page from the server is not treated this way:
// it is read with the page, and its words are never hidden.
//
// Not verified with a screen reader. The words are mounted twice within the
// moment, so `announce` is for a message of words and links, not for children
// that keep state or take focus as they mount.

/** How long the words stay hidden from assistive technology before they are put in again. */
export const CALLOUT_ANNOUNCE_DELAY_MS = 100;

const never = () => () => {};

export function CalloutAnnounce({ children }: { children: ReactNode }) {
  // False while the server's markup is being drawn or taken over, true for a
  // Callout that mounts on a page already running.
  const onRunningPage = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  // Read once, at the first render: a Callout that came with the page stays as it is.
  const [spoken, setSpoken] = useState(!onRunningPage);
  useEffect(() => {
    if (spoken) return;
    const timer = setTimeout(() => setSpoken(true), CALLOUT_ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [spoken]);
  // The keys differ so the words are new nodes when they come back, not the
  // hidden ones with an attribute taken off. `contents`: the wrapper draws no
  // box, so the layout is the same with and without it.
  if (!spoken) {
    return (
      <div key="held" aria-hidden="true" className="contents">
        {children}
      </div>
    );
  }
  return <Fragment key="spoken">{children}</Fragment>;
}
