/**
 * The address of the throwaway Postgres the integration tests may drop and empty tables on: UNDO_PG_URL, on this
 * machine only. Unset, the suites skip. Anything else throws before a connection is made, and never prints the value.
 */
export function localPostgresUrl(value: string | undefined = process.env.UNDO_PG_URL): string | undefined {
  if (!value) return undefined;
  let url: URL | null = null;
  try {
    url = new URL(value);
  } catch {
    // Refused below.
  }
  const local =
    url !== null &&
    (url.protocol === "postgres:" || url.protocol === "postgresql:") &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) &&
    // The client takes these from the query and connects there instead.
    !["host", "hostaddr", "service"].some((name) => url.searchParams.has(name));
  if (!local) throw new Error("UNDO_PG_URL is not a Postgres address on this machine. These tests drop and empty tables: name a throwaway local database.");
  return value;
}
