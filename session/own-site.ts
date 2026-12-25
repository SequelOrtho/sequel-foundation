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
 * hub's own host (isOwnHost). A page cannot set any of what that reads on a
 * form post.
 */
export function pressFrom(headers: HeaderReader, siteUrl: string | undefined = configuredSiteUrl()): "own" | "unsure" | "other" {
  const site = headers.get("sec-fetch-site");
  if (site !== null) return site === "same-origin" || site === "none" ? "own" : site === "cross-site" ? "other" : "unsure";
  const origin = headers.get("origin");
  if (origin === null) return "own";
  const from = parse(origin);
  if (!from?.host) return "unsure";
  if (isOwnHost(from, headers, siteUrl)) return "own";
  return parse(siteUrl)?.host ? "other" : "unsure";
}

/**
 * Whether an address is on this hub: on `siteUrl`'s host (behind Netlify a route
 * can see the deploy's own address as its host), the forwarded one or the plain
 * one. Capitals and a default port written out make no difference: a header's
 * host is read under the address's own scheme, as a browser would.
 */
export function isOwnHost(address: URL, headers: HeaderReader, siteUrl: string | undefined = configuredSiteUrl()): boolean {
  const named = [headers.get("x-forwarded-host")?.split(",")[0].trim(), headers.get("host")];
  return [parse(siteUrl), ...named.map((host) => (host ? parse(`${address.protocol}//${host}`) : null))].some((own) => own?.host === address.host);
}

/** The hub's configured address, found as Auth.js finds it: `AUTH_URL`, or the older `NEXTAUTH_URL` where that is not set. */
function configuredSiteUrl(): string | undefined {
  return process.env.AUTH_URL ?? process.env.NEXTAUTH_URL;
}

function parse(url: string | undefined): URL | null {
  try {
    return new URL(url ?? "");
  } catch {
    return null;
  }
}
