// Saves under way, so Sign Out can wait for them (v0.58.3; DESIGN-CONVENTIONS
// §4 "Sign Out waits for a save under way").
//
// A hub that ends a session on the server refuses every later request made
// with it. A save sent just before Sign Out is pressed, and handled after it,
// was refused, and the edit went with the page. So the Sign Out button waits,
// for a bounded time counted from the press, until the page's saves have been
// answered, and then signs out whatever the answers were.
//
// Three ways a save becomes known here:
//   - `trackSameOriginWrites()` (SessionWatch calls it): every request the page
//     sends to its own site with fetch that is not a read is counted from the
//     call until its answer begins. Nothing about the request or the answer is
//     changed: the page gets back the very promise fetch returned.
//   - `trackSave(promise)`: for a save that does not go through fetch.
//   - `onBeforeSignOut(flush)`: for an edit the page holds and has not sent
//     yet. The press calls it, and what it sends is waited for like the rest.
//
// Pure: no React, no next/*. Safe to import in a server render: on a server
// nothing is counted and nothing is kept, so one person's request can never
// wait on another's.

/** The longest Sign Out waits for saves, counted from the press. */
export const SIGN_OUT_SAVE_WAIT_MS = 5000;

/**
 * How long one save is counted for. A promise that never settles (a request
 * the browser never answers) would otherwise make every later Sign Out in
 * the tab take the whole wait.
 */
export const SAVE_LAPSE_MS = 30_000;

/** Never waited for, whatever a hub says: the sign-out itself, and the sign-in library's own calls. */
const NEVER_TRACKED = ["/auth/", "/api/auth/"];

type Flush = () => unknown;

type FetchWrap = {
  original: typeof fetch;
  wrapper: typeof fetch;
  /** One entry per caller that asked for the wrap. With none left the wrapper passes everything through. */
  users: Set<{ ignore: readonly string[] }>;
};

type Registry = {
  /** Each save still counted: when it began, and a promise that resolves when it is answered. */
  saves: Map<object, { began: number; gone: Promise<void> }>;
  flushes: Set<Flush>;
  fetchWrap: FetchWrap | null;
};

// One registry per window, not per copy of this module: a hot reload, or two
// bundles that each carry the file, must count the same saves and must never
// wrap fetch twice.
const KEY = Symbol.for("@sequel/foundation/session/saves");

function registry(): Registry | null {
  if (typeof window === "undefined") return null;
  const holder = window as unknown as Record<symbol, Registry | undefined>;
  return (holder[KEY] ??= { saves: new Map(), flushes: new Set(), fetchWrap: null });
}

/**
 * Counts a save until its promise settles, whichever way, and gives the same
 * promise back. A save that throws, is aborted, or whose component has gone
 * still leaves the count right; one that never settles stops counting after
 * SAVE_LAPSE_MS.
 */
export function trackSave<P extends PromiseLike<unknown>>(save: P): P {
  const reg = registry();
  if (!reg) return save;
  if (!isThenable(save)) return save;
  const entry = {};
  let answered!: () => void;
  const gone = new Promise<void>((resolve) => (answered = resolve));
  const done = () => {
    reg.saves.delete(entry);
    answered();
  };
  reg.saves.set(entry, { began: Date.now(), gone });
  try {
    // Both arms handled here, so this adds no unhandled rejection of its own;
    // the caller's promise is untouched and still theirs to handle.
    save.then(done, done);
  } catch {
    done();
  }
  return save;
}

/** How many saves are under way now. */
export function savesInFlight(): number {
  const reg = registry();
  if (!reg) return 0;
  const now = Date.now();
  for (const [entry, { began }] of reg.saves) {
    // `began > now`: the clock was set back; the save's age is unknown, so it is not waited for.
    if (now - began >= SAVE_LAPSE_MS || began > now) reg.saves.delete(entry);
  }
  return reg.saves.size;
}

/**
 * For a page that holds an edit it has not sent yet: `flush` sends it. Sign
 * Out calls every registered flush when it is pressed, before it waits. A
 * promise the flush returns is waited for; so is anything it sends with
 * fetch. Returns the function that takes the flush away again (call it on
 * unmount).
 */
export function onBeforeSignOut(flush: Flush): () => void {
  const reg = registry();
  if (!reg) return () => {};
  reg.flushes.add(flush);
  return () => {
    reg.flushes.delete(flush);
  };
}

/** Whether Sign Out has anything to send first or to wait for. */
export function signOutMustWait(): boolean {
  const reg = registry();
  return !!reg && (reg.flushes.size > 0 || savesInFlight() > 0);
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return !!value && (typeof value === "object" || typeof value === "function") && typeof (value as { then?: unknown }).then === "function";
}

/** Sends what the page was holding. A flush that throws does not stop the others, or the sign-out. */
export function flushBeforeSignOut(): void {
  const reg = registry();
  if (!reg) return;
  for (const flush of Array.from(reg.flushes)) {
    try {
      const sent = flush();
      if (isThenable(sent)) trackSave(sent);
    } catch {
      // The page's own fault; the person still pressed Sign Out.
    }
  }
}

export type SaveWaitResult = "none" | "answered" | "limit";

/**
 * Resolves when no save is under way, or `limitMs` after it was called,
 * whichever is first. It never rejects. After the saves it knew of are
 * answered it looks again, for one queued behind them, until none is left:
 * the limit is counted from the call, so saves that keep coming cannot hold
 * it past the limit.
 */
export function waitForSaves(limitMs: number = SIGN_OUT_SAVE_WAIT_MS): Promise<SaveWaitResult> {
  const reg = registry();
  if (!reg || savesInFlight() === 0) return Promise.resolve("none");
  return new Promise<SaveWaitResult>((resolve) => {
    let settled = false;
    let look: ReturnType<typeof setTimeout> | undefined;
    const finish = (result: SaveWaitResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(limit);
      clearTimeout(look);
      resolve(result);
    };
    const limit = setTimeout(() => finish("limit"), Math.max(0, limitMs));
    const round = () => {
      if (settled) return;
      try {
        if (savesInFlight() === 0) return finish("answered");
        const now = Date.now();
        const known = Array.from(reg.saves.values());
        // The first of the known saves to stop counting on its own ends the round too.
        const lapse = Math.min(...known.map(({ began }) => began + SAVE_LAPSE_MS - now));
        const answered = Promise.all(known.map(({ gone }) => gone));
        const lapsed = new Promise<void>((done) => (look = setTimeout(done, Math.max(0, lapse))));
        void Promise.race([answered, lapsed]).then(() => {
          clearTimeout(look);
          // A task later, not a microtask: a save started from the answer's own
          // handler (the next in a queue) has begun by then.
          look = setTimeout(round, 0);
        });
      } catch {
        finish("limit");
      }
    };
    round();
  });
}

function pathOfOwnWrite(input: unknown, init: unknown): string | null {
  const request = input && typeof input === "object" && typeof (input as { url?: unknown }).url === "string" ? (input as { url: string; method?: unknown }) : null;
  const method = String((init as { method?: unknown } | undefined)?.method ?? request?.method ?? "GET").toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return null;
  const address = new URL(request ? request.url : String(input), window.location.href);
  return address.origin === window.location.origin ? address.pathname : null;
}

/**
 * Counts every request this page sends to its own site with fetch that is
 * not a read (GET, HEAD, OPTIONS), from the call until its answer begins, so
 * Sign Out can wait for it. The sign-in library's and the sign-out's own
 * addresses are never counted, nor is a path that starts with one of
 * `ignore` (a long call that is not a save: a draft being written, an export).
 *
 * The page's fetch is replaced by a function that calls the real one with
 * the same arguments and returns the very promise it returned: no request,
 * answer, stream or abort is changed, and nothing is read from either. A
 * request to another site is never looked at further than its address.
 *
 * Returns the function that undoes it. While any caller still wants it the
 * one wrapper stays; a second call adds no second wrapper. When the last
 * caller is gone the page's own fetch is put back, unless something else
 * has wrapped fetch since: then the wrapper stays in that chain and passes
 * everything through untouched and uncounted.
 */
export function trackSameOriginWrites({ ignore = [] }: { ignore?: readonly string[] } = {}): () => void {
  const reg = registry();
  if (!reg || typeof window.fetch !== "function") return () => {};
  const user = { ignore: ignore.filter((path) => typeof path === "string" && path.startsWith("/")) };
  if (!reg.fetchWrap) {
    const original = window.fetch;
    const users: FetchWrap["users"] = new Set();
    const wrapper = function (this: unknown, ...args: Parameters<typeof fetch>) {
      const answer = original.apply(this as typeof globalThis, args);
      try {
        if (users.size > 0) {
          const path = pathOfOwnWrite(args[0], args[1]);
          if (path !== null && !isIgnored(path, users)) trackSave(answer);
        }
      } catch {
        // An address that can't be read: the request went as it was, uncounted.
      }
      return answer;
    } as typeof fetch;
    reg.fetchWrap = { original, wrapper, users };
    window.fetch = wrapper;
  }
  const wrap = reg.fetchWrap;
  wrap.users.add(user);
  return () => {
    wrap.users.delete(user);
    if (wrap.users.size === 0 && reg.fetchWrap === wrap && window.fetch === wrap.wrapper) {
      window.fetch = wrap.original;
      reg.fetchWrap = null;
    }
  };
}

function isIgnored(path: string, users: FetchWrap["users"]): boolean {
  if (NEVER_TRACKED.some((start) => path.startsWith(start))) return true;
  for (const { ignore } of users) if (ignore.some((start) => path.startsWith(start))) return true;
  return false;
}

/** Test-only: forget every save and flush, and put the page's own fetch back. */
export function resetSavesForTests(): void {
  const reg = registry();
  if (!reg) return;
  reg.saves.clear();
  reg.flushes.clear();
  if (reg.fetchWrap) {
    if (window.fetch === reg.fetchWrap.wrapper) window.fetch = reg.fetchWrap.original;
    reg.fetchWrap.users.clear();
    reg.fetchWrap = null;
  }
}
