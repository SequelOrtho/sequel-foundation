import Link from "next/link";
import { useId, type HTMLAttributes, type ReactNode } from "react";
import { Button } from "./Button";
import { TileIcon, type TileIconName } from "./TileIcon";
import { LANDING_SHORTCUT_MAX, isLandingCount, waitingWords, type LandingShortcut } from "./landing";

// The landing page (DESIGN-CONVENTIONS §5 "A landing page greets and shows
// the doors"): a branded band, then one large card per destination. Lifted
// from the Scheduler Hub's chooser (`components/ModuleChooser.tsx`, its pull
// request #181) after the owner's ruling (Mike, 2026-12-06), of that page: "I
// love the landing page design by the way"; asked "Do you want the
// landing-page look on the other hubs once Scheduler #181 merges?": "yes".
//
// Everything else here is an engineering choice, not an owner ruling.
//
// These components draw what they are handed and read nothing: no clock, no
// session, no data. The hub's own loader works out the greeting, the date,
// each card's numbers and its shortcuts on the server (the rules are in
// `ui/landing.ts`), scoped to what each destination would show that viewer.
// They hold no state, so they render on the server or inside a client
// component alike.
//
// Why a card is not an AreaTile: an AreaTile is ONE link holding an icon, a
// title and a line of text. A card here holds several links, a row of
// numbers and a button, which cannot sit inside a link.
//
// No `className` on the band or a card: Tailwind v4 lets the stylesheet, not
// the order of the class string, pick between two utilities, so a caller's
// colour or spacing could lose without a word. The grid takes `columns`.
//
// Two marks and a list of waiting lines (v0.47.0). Asked "should the shared
// landing card take a second mark?" (the Scheduler's chooser showed "Your
// Current Role" and "Opened Last", and the card held one), the owner (Mike,
// 2026-12-08) answered: "D2-Yes". The rest is an engineering choice: `marks`
// beside `mark`, the glyph as a named set, the cap of two, and `waiting` as
// one line or a list with a words-only line. The last is not in his answer:
// the chooser had gained labelled waiting lines after the question was
// written, and it cannot move onto this card without them.

export const LANDING_STAT_MAX = 3;
/** The most marks one card shows; extras are left off, as extra numbers and shortcuts are. */
export const LANDING_MARK_MAX = 2;

const LINK_FOCUS = "rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand";

// The band's ground and its ink. The ground runs from the entity's navy to the
// deeper step of its brand colour (`brand-600`, the primary Button's hover
// fill); both turn light in dark mode, so the ink flips to dark there (the
// solid Button's rule). The explicit `dark:` twin also keeps the theme's
// contrast rescue off the words. tests/landing-contrast.test.ts holds the
// words to 4.5:1 along the whole run, plain and under the ring's 10% wash,
// for every entity, in both themes. The Scheduler's band ended on `brand`:
// under the ring that is 4.1:1 for OrthoNebraska's blue in light mode.
export const LANDING_BAND_GROUND_CLASS = "bg-brand-navy bg-linear-to-br from-brand-navy to-brand-600";
export const LANDING_BAND_INK_CLASS = "text-white dark:text-zinc-900";

const INK = LANDING_BAND_INK_CLASS;
const SMALL_HEADING = "text-xs font-semibold uppercase tracking-wide text-zinc-600 dark:text-zinc-400";

export function LandingBand({
  hubName,
  greeting = "Welcome",
  heading,
  dateLine,
  sentence,
}: {
  /** The hub's name, as its header writes it ("Sequel Scheduler Hub"). */
  hubName: string;
  /** `greetingFor(session name, now)`. The viewer's first name is the only name this page carries. */
  greeting?: string;
  /** The page's one h1, Title Case ("Choose a Scheduler"). */
  heading: string;
  /** `dateInWords(now)`. */
  dateLine?: string;
  /** One sentence: what to do here. */
  sentence?: ReactNode;
}) {
  return (
    <div data-landing-band className={`relative overflow-hidden rounded-2xl px-6 py-8 shadow-md sm:px-10 sm:py-10 ${LANDING_BAND_GROUND_CLASS} ${INK}`}>
      <span aria-hidden="true" className="pointer-events-none absolute -right-20 -top-24 hidden h-72 w-72 rounded-full border-[28px] border-white/10 lg:block dark:border-zinc-900/10" />
      <p className={`text-xs font-semibold uppercase tracking-widest ${INK}`}>{hubName}</p>
      <p data-landing-greeting className={`mt-4 text-lg font-medium ${INK}`}>
        {greeting}
      </p>
      <h1 className={`mt-1 text-3xl font-bold wrap-break-word sm:text-4xl ${INK}`}>{heading}</h1>
      {dateLine && <p className={`mt-2 text-sm font-medium ${INK}`}>{dateLine}</p>}
      {sentence != null && sentence !== "" && typeof sentence !== "boolean" && <p className={`mt-4 max-w-2xl ${INK}`}>{sentence}</p>}
    </div>
  );
}

// One column on a phone, side by side when wide. Spelled out per count so
// each is a class the hub's stylesheet build finds.
const GRID: Record<1 | 2 | 3, string> = {
  1: "grid gap-6",
  2: "grid gap-6 md:grid-cols-2",
  3: "grid gap-6 md:grid-cols-2 xl:grid-cols-3",
};

/** The band above its cards, with the page's spacing between them. */
export function Landing({ children }: { children: ReactNode }) {
  return <div className="flex flex-col gap-8">{children}</div>;
}

export function LandingCardGrid({
  columns = 2,
  children,
  ...rest
}: {
  /** The most cards side by side on a wide screen. */
  columns?: 1 | 2 | 3;
  children: ReactNode;
} & Omit<HTMLAttributes<HTMLDivElement>, "className" | "children">) {
  return (
    <div data-landing-cards {...rest} className={GRID[columns]}>
      {children}
    </div>
  );
}

export type LandingStat = {
  /** What is counted, in the word the destination's own list uses for it. */
  label: string;
  /** A count. One that could not be read is null or left out, and the number is not shown. */
  value?: number | null;
  /** The number needs attention: a red box, a warning glyph before the label, and ", needs attention" after it for a screen reader. */
  alert?: boolean;
};

export type LandingWaiting = {
  /**
   * How many items wait for the viewer. The line shows only above zero.
   * `null` is for a count that exists but cannot be shown (too many to count,
   * or the read failed): with a `label` the line shows a "?" badge and the
   * words; without one it is not shown. Never pass zero for "unknown".
   */
  count: number | null;
  /** The queue the line opens. */
  href: string;
  /**
   * The words; `waitingWords(count)` when left out. In a list of lines the
   * link is named "count + label", so the label leaves the number out
   * ("decisions waiting for you"). A single line is named by its label alone:
   * a hub that moves from one `waiting` object to a list drops the number
   * from its label, or it is said twice ("3 3 decisions waiting for you").
   */
  label?: string;
};

/** The glyph before a mark's words: a check, or a return arrow for "opened last". */
export type LandingMarkGlyph = "check" | "return";

export type LandingMark = {
  /** A few words that the hub's data can back ("Your Current Role"). It stays on one line, so keep it to a few words. */
  label: string;
  /** One sentence more, for a tooltip and a screen reader. */
  explained?: string;
  /** The glyph before the words, hidden from readers. Left out: a check. */
  glyph?: LandingMarkGlyph;
};

export type LandingCardProps = {
  /** The destination's glyph from the shared set (DESIGN-CONVENTIONS §5 "Tiles carry an icon"). */
  icon: TileIconName;
  /** The destination's name, Title Case. */
  title: string;
  /** Where the title and the Open button lead. */
  href: string;
  /** One line: what the destination is for. */
  description: ReactNode;
  /** Up to three counts. None readable, or none given: the card shows without numbers. */
  stats?: readonly LandingStat[] | null;
  /** The heading over the numbers. */
  statsTitle?: string;
  /** `landingWeek(now).label`, printed beside the heading. */
  weekLabel?: string;
  /**
   * "N items waiting for you", shown only when the count is above zero. A list
   * draws one line per queue, each its own link ("3 decisions", "2 swaps").
   */
  waiting?: LandingWaiting | readonly LandingWaiting[] | null;
  /** Pages the viewer may open, three at most (`landingShortcuts`). */
  shortcuts?: readonly LandingShortcut[] | null;
  /** The button. Left out: "Open <title>", to `href`. */
  open?: { label: string; href: string };
  /** A mark on one card, in words the data can back. */
  mark?: LandingMark | null;
  /** More marks, in the order given, after `mark`. Two marks at most in all (`LANDING_MARK_MAX`). */
  marks?: readonly LandingMark[] | null;
} & Omit<HTMLAttributes<HTMLElement>, "className" | "children" | "title" | "aria-labelledby">;

// Three numbers sit in one row only where the CARD is wide enough (a container
// query, since a card is narrow on a phone and again when three share a row).
const STAT_GRID: Record<number, string> = { 1: "grid-cols-2", 2: "grid-cols-2", 3: "grid-cols-2 @md:grid-cols-3" };
const number = new Intl.NumberFormat("en-US");
const MARK_GLYPH: Record<LandingMarkGlyph, string> = { check: "✓", return: "↩" };
// An own-key lookup: a glyph that came from untyped data ("__proto__",
// "toString") must not reach the object's prototype. Anything unknown is the check.
const markGlyph = (glyph: unknown): string => (typeof glyph === "string" && Object.hasOwn(MARK_GLYPH, glyph) ? MARK_GLYPH[glyph as LandingMarkGlyph] : MARK_GLYPH.check);
/** The "?" badge of a waiting line whose count cannot be shown. Its outline is zinc-500 in both themes: 3:1 against the card (tests/landing-contrast.test.ts). */
export const LANDING_WAITING_UNKNOWN_BADGE_CLASS = "border border-zinc-500 text-zinc-700 dark:text-zinc-200";
const WAITING_LINK = `${LINK_FOCUS} inline-flex min-h-6 items-center gap-2 text-sm font-medium text-brand-navy hover:underline`;

// A line is drawn for a count above zero, or for a count that cannot be shown
// (null) when the hub gave words for it. Zero, or nothing to say: no line.
type ShownWaiting = { count: number | null; href: string; label?: string };
const shownWaiting = (w: LandingWaiting | null | undefined): ShownWaiting | null => {
  if (!w) return null;
  if (w.count === null) return w.label?.trim() ? { count: null, href: w.href, label: w.label } : null;
  return isLandingCount(w.count) && w.count > 0 ? w : null;
};

function WaitingBadge({ count }: { count: number | null }) {
  return count === null ? (
    // Outlined, not filled: "there is something here, the number is not known".
    <span aria-hidden="true" data-landing-waiting-unknown className={`inline-flex min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-xs font-bold ${LANDING_WAITING_UNKNOWN_BADGE_CLASS}`}>
      ?
    </span>
  ) : (
    <span aria-hidden="true" className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-brand-danger px-1.5 text-xs font-bold tabular-nums text-white dark:text-zinc-900">
      {number.format(count)}
    </span>
  );
}

export function LandingCard({ icon, title, href, description, stats, statsTitle = "This week", weekLabel, waiting, shortcuts, open, mark, marks, ...rest }: LandingCardProps) {
  const titleId = useId();
  const shown = (stats ?? []).filter((s): s is LandingStat & { value: number } => isLandingCount(s.value)).slice(0, LANDING_STAT_MAX);
  const links = (shortcuts ?? []).slice(0, LANDING_SHORTCUT_MAX);
  const isWaitingList = (w: LandingCardProps["waiting"]): w is readonly LandingWaiting[] => Array.isArray(w);
  const waits = isWaitingList(waiting) ? null : shownWaiting(waiting);
  // In a list, a label of nothing but spaces is no label: the line reads
  // `waitingWords`, so its link is never left without a name. (The single
  // form keeps v0.46.4's handling of a blank label, markup unchanged.)
  const waitLines = isWaitingList(waiting)
    ? waiting
        .map(shownWaiting)
        .filter((w): w is ShownWaiting => w !== null)
        .map((w) => ({ ...w, label: w.label?.trim() ? w.label : undefined }))
    : [];
  // `mark` first, then `marks`; a mark with no words is never an empty pill.
  const shownMarks = [mark, ...(marks ?? [])].filter((m): m is LandingMark => !!m && typeof m.label === "string" && m.label.trim() !== "").slice(0, LANDING_MARK_MAX);
  const button = open ?? { label: `Open ${title}`, href };
  return (
    <section
      data-landing-card
      {...rest}
      aria-labelledby={titleId}
      className="@container flex min-w-0 flex-col gap-5 rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm focus-within:border-brand hover:border-brand-navy/40 hover:shadow-lg motion-safe:transition motion-safe:duration-200 motion-safe:hover:-translate-y-0.5 sm:p-7 dark:border-zinc-800 dark:bg-zinc-900 dark:hover:border-brand-navy/40 dark:focus-within:border-brand"
    >
      <div className="flex items-start gap-4">
        <span aria-hidden="true" className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-brand/10">
          <TileIcon name={icon} size={30} />
        </span>
        <div className="min-w-0">
          {shownMarks.length > 0 && (
            // Side by side, and one under the other where the column is
            // narrow (a phone): each mark's own bottom margin is the row gap.
            <div data-landing-marks className="flex flex-wrap gap-x-2">
              {shownMarks.map((m, i) => (
                <p
                  key={i}
                  data-landing-mark
                  title={m.explained}
                  className="relative mb-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded-full border border-zinc-300 bg-brand-surface px-2 py-0.5 text-xs font-medium text-zinc-700 dark:border-zinc-700 dark:text-zinc-300"
                >
                  <span aria-hidden="true">{markGlyph(m.glyph)}</span> {m.label}
                  {m.explained && <span className="sr-only">. {m.explained}.</span>}
                </p>
              ))}
            </div>
          )}
          <h2 id={titleId} className="text-xl font-bold wrap-break-word text-brand-navy sm:text-2xl">
            <Link href={href} className={`${LINK_FOCUS} hover:underline`}>
              {title}
            </Link>
          </h2>
          <p className="mt-1 text-sm text-zinc-600 dark:text-zinc-400">{description}</p>
        </div>
      </div>

      {shown.length > 0 && (
        <div data-landing-stats>
          <h3 className={SMALL_HEADING}>
            {statsTitle}
            {weekLabel ? ` · ${weekLabel}` : ""}
          </h3>
          <dl className={`mt-2 grid gap-3 ${STAT_GRID[shown.length]}`}>
            {shown.map((s) => (
              <div
                key={s.label}
                className={`flex min-w-0 flex-col-reverse justify-end rounded-lg border p-3 ${
                  s.alert ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950" : "border-zinc-200 bg-brand-surface dark:border-zinc-800"
                }`}
              >
                <dt className={`text-xs ${s.alert ? "text-red-900 dark:text-red-200" : "text-zinc-600 dark:text-zinc-400"}`}>
                  {s.alert && <span aria-hidden="true">⚠ </span>}
                  {s.label}
                  {/* The colour and the glyph are not the only signal: a
                      screen reader hears it too. */}
                  {s.alert && <span className="sr-only">, needs attention</span>}
                </dt>
                <dd className={`text-2xl font-bold tabular-nums ${s.alert ? "text-red-700 dark:text-red-300" : "text-brand-navy"}`}>{number.format(s.value)}</dd>
              </div>
            ))}
          </dl>
        </div>
      )}

      {waits && (
        <p>
          <Link href={waits.href} data-landing-waiting className={WAITING_LINK}>
            <WaitingBadge count={waits.count} />
            {waits.label ?? waitingWords(waits.count ?? 0)}
          </Link>
        </p>
      )}

      {waitLines.length > 0 && (
        <ul data-landing-waiting-lines className="flex flex-col gap-1.5">
          {waitLines.map((w, i) => (
            <li key={i}>
              {/* The badge is hidden from readers, so with the hub's own
                  words the link's name puts the number back in front of them. */}
              <Link href={w.href} data-landing-waiting aria-label={w.count !== null && w.label ? `${number.format(w.count)} ${w.label}` : undefined} className={WAITING_LINK}>
                <WaitingBadge count={w.count} />
                <span>{w.label ?? waitingWords(w.count ?? 0)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}

      {links.length > 0 && (
        <nav aria-label={`${title} shortcuts`}>
          <h3 className={SMALL_HEADING}>Go straight to</h3>
          <ul className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
            {links.map((s) => (
              <li key={s.href}>
                <Link href={s.href} className={`${LINK_FOCUS} inline-flex min-h-7 items-center text-sm font-medium text-brand underline-offset-2 hover:underline`}>
                  {s.label}
                  <span aria-hidden="true">&nbsp;→</span>
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      )}

      <div className="mt-auto pt-1">
        <Button href={button.href} size="lg" className="w-full text-center sm:w-auto">
          {button.label}
        </Button>
      </div>
    </section>
  );
}
