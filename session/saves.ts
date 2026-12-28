// Saves under way, so Sign Out can wait for them (v0.58.3; DESIGN-CONVENTIONS
// §4 "Sign Out waits for a save under way").
//
// A hub that ends a session on the server refuses every later request made
// with it. A save sent just before Sign Out is pressed, and handled after it,
// was refused, and the edit went with the page. So a press of Sign Out waits,
// for a bounded time counted from the press, until the page's saves have been
// answered, and then signs out; since v0.58.6 not when one of them was refused
// or failed (savesFailed; SignOutForm says when). A Sign Out finished
// by a save that landed under its question (v0.58.5) waits for no save: it
// asks here whether any is under way (savesUnanswered), and then does not go.
//
// Three ways a save becomes known here:
//   - `trackSameOriginWrites()` (SessionWatch calls it): every request the page
//     sends to its own site with fetch that is not a read is counted from the
//     call until its answer begins. Nothing about the request or the answer is
//     changed. (A counted request comes back as a promise that follows
//     fetch's own one step later, with the same answer or reason.)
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

/**
 * How long the page must stay quiet, once its saves are answered, before the
 * wait is over. A page that reads a save's answer and then sends the next
 * save, or a flush that sends after a step of its own, begins that save
 * within this time.
 */
export const SAVE_SETTLE_MS = 150;

/**
 * Set in the tab's session storage when the sign-out was sent as the page
 * went. A page that comes straight back (a reload can be answered before the
 * sign-out is handled) reads it, in SessionWatch, and asks at once whether it
 * is still signed in.
 */
export const SIGNED_OUT_AS_PAGE_WENT_KEY = "sequel.signed-out-as-page-went";

/** Never waited for, whatever a hub says: the sign-out itself, and the sign-in library's own calls. */
const NEVER_TRACKED = ["/auth", "/api/auth"];

type Flush = () => unknown;

type FetchWrap = {
  /** What `fetch` was when the newest wrapper went on, and that wrapper. */
  original: typeof fetch;
  wrapper: typeof fetch;
  /** One entry per caller that asked for the wrap. With none left a wrapper passes everything through. */
  users: Set<{ ignore: readonly string[] }>;
  /** Promises already counted, so a request that passes two wrappers is counted once. */
  counted: WeakSet<object>;
  warned: boolean;
};

type Registry = {
  /** Each save still counted: when it began, and a promise that resolves when it is answered. */
  saves: Map<object, { began: number; gone: Promise<void>; done: () => void }>;
  flushes: Set<Flush>;
  // Optional, these four: another copy of this module may have made the registry.
  /** Every save not answered yet, also one that has stopped counting in `saves`. */
  unanswered?: Set<object>;
  /** How many saves were refused or failed. */
  failed?: number;
  /** How many of those were answered 401: the session had ended. */
  refusedSignedOut?: number;
  /** Told when a save begins, and when one is refused or fails. */
  onNews?: Set<() => void>;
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
 *
 * One thing watching changes for a caller of this function: a failed save
 * whose promise the page never looks at (no `await`, no `then`, no `catch`) is
 * no longer reported by the browser as an unhandled rejection. Any way of
 * watching a promise marks it as handled, and the caller keeps the promise it
 * passed in, so nothing here can stand in for it. (The fetch wrapper below is
 * the only holder of the promise it watches, and hands the page another.)
 */
export function trackSave<P extends PromiseLike<unknown>>(save: P): P {
  const reg = registry();
  if (!reg) return save;
  if (!isThenable(save)) return save;
  count(reg, save);
  tellNews(reg); // a save has begun
  return save;
}

function count(reg: Registry, save: PromiseLike<unknown>): void {
  const entry = {};
  let answered!: () => void;
  const gone = new Promise<void>((resolve) => (answered = resolve));
  const done = () => {
    reg.saves.delete(entry);
    answered();
  };
  reg.saves.set(entry, { began: Date.now(), gone, done });
  const unanswered = (reg.unanswered ??= new Set());
  unanswered.add(entry);
  try {
    // Both arms handled here, so this adds no unhandled rejection of its own.
    save.then(
      (answer) => {
        unanswered.delete(entry);
        done();
        if (!isRefusal(answer)) return;
        if ((answer as { status?: unknown }).status === 401) reg.refusedSignedOut = (reg.refusedSignedOut ?? 0) + 1;
        saveFailed(reg);
      },
      () => {
        unanswered.delete(entry);
        done();
        saveFailed(reg);
      },
    );
  } catch {
    unanswered.delete(entry);
    done();
  }
}

// A Response that refuses, or a save's own `{ ok: false }`. Not `ok` alone for a
// Response: one that redirects (a server action that saved and moves on) is not ok either.
function isRefusal(answer: unknown): boolean {
  if (!answer || typeof answer !== "object") return false;
  const { ok, status } = answer as { ok?: unknown; status?: unknown };
  return typeof status === "number" ? status >= 400 : ok === false;
}

function saveFailed(reg: Registry): void {
  reg.failed = (reg.failed ?? 0) + 1;
  tellNews(reg);
}

function tellNews(reg: Registry): void {
  for (const listener of Array.from(reg.onNews ?? [])) listener();
}

/**
 * How many counted saves this page has had refused or failed, a flush that
 * threw included. Only an answer that says so is known: one that refuses in
 * the body of a 200 is not. A request the page aborted itself counts: a
 * timeout made by hand rejects in the same way, and is a real failure.
 */
export function savesFailed(): number {
  return registry()?.failed ?? 0;
}

/**
 * How many of savesFailed were answered 401. A hub's 401 should mean that there
 * is no session (one who may not do it is answered 403), so nobody is signed
 * in; a route that answers 401 to a signed-in person is taken for that too.
 *
 * Known only from an answer that carries its status: a Response, or a tracked
 * save that resolves with `{ ok, status }`. One that rejects, or gives
 * `{ ok: false }` alone, is an ordinary failure here.
 */
export function savesRefusedSignedOut(): number {
  return registry()?.refusedSignedOut ?? 0;
}

/** Calls back when a save begins, and when savesFailed goes up; returns the function that stops it. */
export function onSaveNews(listener: () => void): () => void {
  const reg = registry();
  if (!reg) return () => {};
  const listeners = (reg.onNews ??= new Set());
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * How many saves have had no answer yet, however long ago they began: unlike
 * savesInFlight it does not stop counting one after SAVE_LAPSE_MS. For a Sign
 * Out that nobody pressed again, which must never go over one.
 */
export function savesUnanswered(): number {
  return Math.max(registry()?.unanswered?.size ?? 0, savesInFlight());
}

/** How many saves are under way now. */
export function savesInFlight(): number {
  const reg = registry();
  if (!reg) return 0;
  const now = Date.now();
  for (const { began, done } of Array.from(reg.saves.values())) {
    // `began > now`: the clock was set back; the save's age is unknown, so it is not waited for.
    if (now - began >= SAVE_LAPSE_MS || began > now) done();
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

/**
 * Sends what the page was holding, and says how many flushes were called. A
 * flush that throws does not stop the others, or the sign-out.
 */
export function flushBeforeSignOut(): number {
  const reg = registry();
  if (!reg) return 0;
  const flushes = Array.from(reg.flushes);
  for (const flush of flushes) {
    try {
      const sent = flush();
      // Counted, but not told of as a save that began: an async flush with
      // nothing to send returns a promise too. What it does send is told of
      // by the fetch wrapper, or by its own trackSave.
      if (isThenable(sent)) count(reg, sent);
    } catch {
      // The page's own fault; the person still pressed Sign Out.
      saveFailed(reg);
    }
  }
  return flushes.length;
}

export type SaveWaitResult = "none" | "answered" | "limit";

/**
 * Resolves when the page's saves are answered and it has then stayed quiet
 * for `settleMs`, or `limitMs` after the call, whichever is first. It never
 * rejects. The quiet time is what catches a save queued behind another: one
 * the page sends only once it has read the first one's answer. The limit is
 * counted from the call, so saves that keep coming cannot hold it longer.
 *
 * With nothing under way at the call it is over at once ("none"), unless
 * `held`: then the quiet time is kept first, for a flush that has just been
 * called and sends its save a step later.
 */
export function waitForSaves(
  limitMs: number = SIGN_OUT_SAVE_WAIT_MS,
  { settleMs = SAVE_SETTLE_MS, held = false }: { settleMs?: number; held?: boolean } = {},
): Promise<SaveWaitResult> {
  const reg = registry();
  if (!reg || (!held && savesInFlight() === 0)) return Promise.resolve("none");
  return new Promise<SaveWaitResult>((resolve) => {
    let settled = false;
    let sawSave = false;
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
        clearTimeout(look);
        if (savesInFlight() === 0) {
          // Quiet now. Over only if it is still quiet when the time is up.
          look = setTimeout(() => (savesInFlight() === 0 ? finish(sawSave ? "answered" : "none") : round()), Math.max(0, settleMs));
          return;
        }
        sawSave = true;
        const now = Date.now();
        const known = Array.from(reg.saves.values());
        // The first of the known saves to stop counting on its own ends the round too.
        const lapse = Math.min(...known.map(({ began }) => began + SAVE_LAPSE_MS - now));
        const answered = Promise.all(known.map(({ gone }) => gone));
        const lapsed = new Promise<void>((done) => (look = setTimeout(done, Math.max(0, lapse))));
        void Promise.race([answered, lapsed]).then(round);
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
 * addresses are never counted, nor is a path a hub names in `ignore` (a long
 * call that is not a save: a draft being written, an export). An entry names
 * whole path segments: "/api/export" leaves out "/api/export" and
 * "/api/export/7", not "/api/exports". "/" alone names nothing.
 *
 * The page's fetch is replaced by a function that calls the real one with
 * the same arguments: no request, answer, stream or abort is changed, and of
 * an answer only its status is read. For a request that is not counted the very
 * promise is returned. For one that is, the page gets a promise that follows
 * it one step later, with the same answer or the same reason, so that a
 * failure the page ignores is still reported as unhandled. A request to
 * another site is never looked at further than its address.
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
  const user = { ignore: ignore.flatMap((path) => (typeof path === "string" && path.startsWith("/") && wholeSegments(path) ? [wholeSegments(path)] : [])) };
  if (!reg.fetchWrap) {
    reg.fetchWrap = { original: window.fetch, wrapper: window.fetch, users: new Set(), counted: new WeakSet(), warned: false };
    putOn(reg.fetchWrap);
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

// Puts a counting wrapper over whatever `fetch` is now.
function putOn(wrap: FetchWrap): void {
  const original = window.fetch;
  const { users, counted } = wrap;
  const wrapper = function (this: unknown, ...args: Parameters<typeof fetch>) {
    const answer = original.apply(this as typeof globalThis, args);
    try {
      if (users.size > 0 && answer instanceof Promise && !counted.has(answer)) {
        const path = pathOfOwnWrite(args[0], args[1]);
        if (path !== null && !isIgnored(path, users)) {
          trackSave(answer);
          // Watching a promise marks it handled, so a failed write the page
          // never looks at would no longer be reported as unhandled. The page
          // is handed a promise that follows this one (same answer, same
          // reason) and that nobody here watches, so its failure is the
          // page's to handle or to hear of, as with no count kept.
          const passed = answer.then((response) => response);
          counted.add(answer);
          counted.add(passed);
          return passed;
        }
      }
    } catch {
      // An address that can't be read: the request went as it was, uncounted.
    }
    return answer;
  } as typeof fetch;
  wrap.original = original;
  wrap.wrapper = wrapper;
  window.fetch = wrapper;
}

/**
 * Something has replaced the page's fetch since the wrapper went on. If it
 * wrapped ours, nothing is lost; if it put back a fetch it had saved earlier,
 * saves have gone uncounted since, and nothing said so. The two cannot be
 * told apart, so the wrapper goes on again, over whatever is there (a request
 * that passes both is counted once), and it is said once in the console.
 * Sign Out calls this at the press: it helps a save sent from then on.
 */
export function restoreSaveCounting(): boolean {
  const wrap = registry()?.fetchWrap;
  if (!wrap || wrap.users.size === 0 || typeof window.fetch !== "function" || window.fetch === wrap.wrapper) return false;
  putOn(wrap);
  if (!wrap.warned) {
    wrap.warned = true;
    console.warn("[session] The page's fetch was replaced after SessionWatch began counting saves. Counting is back on; a save sent in between may not have been waited for by Sign Out.");
  }
  return true;
}

// "/api/export/" and "/api/export" are one entry; "/" names nothing.
function wholeSegments(path: string): string {
  return path.replace(/\/+$/, "");
}

function isIgnored(path: string, users: FetchWrap["users"]): boolean {
  const under = (start: string) => path === start || path.startsWith(`${start}/`);
  if (NEVER_TRACKED.some(under)) return true;
  for (const { ignore } of users) if (ignore.some(under)) return true;
  return false;
}

/** Test-only: forget every save and flush, and put the page's own fetch back. */
export function resetSavesForTests(): void {
  const reg = registry();
  if (!reg) return;
  for (const { done } of Array.from(reg.saves.values())) done();
  reg.flushes.clear();
  reg.failed = 0;
  reg.refusedSignedOut = 0;
  reg.onNews?.clear();
  reg.unanswered?.clear();
  if (reg.fetchWrap) {
    if (window.fetch === reg.fetchWrap.wrapper) window.fetch = reg.fetchWrap.original;
    reg.fetchWrap.users.clear();
    reg.fetchWrap = null;
  }
}
