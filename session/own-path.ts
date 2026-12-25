// The one rule for an address on this hub, shared by the after-sign-in address
// (./policy) and the Ask the Hub links (../assistant/render). Private to the
// package: it is not in package.json "exports".

/** A path on this hub: exactly one leading slash and no control characters. */
export function isOwnPath(value: string): boolean {
  return /^\/(?![/\\])/.test(value) && !/[\u0000-\u001f]/.test(value);
}
