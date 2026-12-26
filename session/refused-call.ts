// A refused call the page can see (v0.58.0). With `recheckOnRefusal`,
// SessionWatch learns that one of the page's own /api/ calls was answered 401
// or 403 from the browser's record of finished requests, and then asks who is
// signed in. That record carries the status only for a request that ran to
// its end. One the caller gives up on first (an abort from a clean-up or a
// time limit, right after it has looked at the status) is recorded with no
// status, so the signed-out screen never comes up for it. A caller that looks
// only at `res.ok` or `res.status` is the one that can stop that early: it
// has no reason to wait for the body.
//
// The same happens with no abort when the answer says `Cache-Control: no-store`
// and its body is never read: Chromium keeps no record of it at all. The
// proxy's own 401 no longer says so (REFUSED_API_CACHE_CONTROL in ./policy), but
// a route's own refusal may.
//
// `settleRefusal` waits for a refused answer's body to arrive, on a copy, so
// the caller can still read it, and a caller that never does has lost
// nothing:
//
//   const res = await settleRefusal(await fetch("/api/things", { signal }));
//   if (!res.ok) return showError();
//
// Pure: no React, no next/*. It never throws, and it does nothing to an
// answer that is not a 401 or a 403.

/** The longest a refused answer's body is waited for. After it the caller goes on. */
export const REFUSAL_BODY_WAIT_MS = 2000;

/**
 * Waits until a refused answer (401 or 403) has arrived whole, and gives the
 * same response back, its body still unread. Any other answer, one whose body
 * was already read, and anything that is not a response come straight back.
 */
export async function settleRefusal<R extends Response>(res: R): Promise<R> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    if ((res.status !== 401 && res.status !== 403) || res.bodyUsed || !res.body) return res;
    // Read to the end, never cancelled: an answer cut short is recorded like
    // one that was given up on.
    const arrived = res.clone().arrayBuffer();
    // A body that never ends must not hold the caller: the read is left running.
    const waited = new Promise<void>((resolve) => (timer = setTimeout(resolve, REFUSAL_BODY_WAIT_MS)));
    await Promise.race([arrived, waited]).catch(() => {});
    arrived.catch(() => {});
  } catch {
    // A stand-in for a response, or a body that can't be copied: as before.
  } finally {
    clearTimeout(timer);
  }
  return res;
}
