import pg from "pg";

const HERE = ["localhost", "127.0.0.1", "::1"];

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
    HERE.includes(url.hostname.replace(/^\[|\]$/g, "")) &&
    // The client takes a host, a service or a whole other address from the query, and reads a value with white space in
    // it another way than URL does. Neither is needed here.
    !value.includes("?") &&
    !/[\s\p{Cc}]/u.test(value) &&
    // The client's own reading of it, in both the ways these tests hand it over. Nothing is connected to.
    [new pg.Client(value), new pg.Client({ connectionString: value })].every((client) => HERE.includes(client.host));
  if (!local) throw new Error("UNDO_PG_URL is not a Postgres address on this machine. These tests drop and empty tables: name a throwaway local database.");
  return value;
}
