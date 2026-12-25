// The one rule for whether a form press came from this hub's own pages, shared
// by the sign-in start and Sign Out routes (./policy). Private to the package:
// it is not in package.json "exports".

type HeaderReader = { get(name: string): string | null };

/**
 * Where a press came from, by what the browser itself says:
 *
 * - `own`: this hub, an address typed by hand, or a request with neither header
 *   (a very old browser, tooling). A real press must never be a dead end.
 * - `other`: another site.
 * - `unsure`: a sister address of the same site, a word this rule does not
 *   know, or an Origin that can't be judged: it names no host (the hub's own
 *   page says "null" too, under a `no-referrer` policy), or the hub's address is
 *   not configured.
 *
 * Starting a sign-in takes `own` only: a refused press lands on the sign-in
 * page, one press from the same place. Sign Out refuses `other` only: a refused
 * one would leave the person signed in.
 *
 * `Sec-Fetch-Site` answers when it is there. Without it, `Origin` must name the
 * hub's own host, which is any of three: `siteUrl`'s (behind Netlify a route can
 * see the deploy's own address as its host), the forwarded host and the plain
 * one. A page cannot set any of them on a form post.
 */
export function pressFrom(headers: HeaderReader, siteUrl: string | undefined = process.env.AUTH_URL): "own" | "unsure" | "other" {
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" || site === "none" ? "own" : site === "cross-site" ? "other" : "unsure";
  const origin = headers.get("origin");
  if (origin === null) return "own";
  const from = hostOf(origin);
  if (from === null) return "unsure";
  if (ownHosts(headers, siteUrl).includes(from)) return "own";
  return hostOf(siteUrl) === null ? "unsure" : "other";
}

/** The hosts this hub may go by on a request: `siteUrl`'s, the forwarded one and the plain one. */
export function ownHosts(headers: HeaderReader, siteUrl: string | undefined = process.env.AUTH_URL): string[] {
  return [hostOf(siteUrl), headers.get("x-forwarded-host")?.split(",")[0].trim(), headers.get("host")].filter((host): host is string => Boolean(host));
}

function hostOf(url: string | undefined): string | null {
  try {
    return new URL(url ?? "").host || null;
  } catch {
    return null;
  }
}
