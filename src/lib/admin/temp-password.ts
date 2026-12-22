import { randomInt } from "crypto";

// No 0/O, 1/I/l/i, o — easy to read aloud or copy by hand.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";

/**
 * Temporary password for a new or reset client login, shaped
 * `XXX-XXX-XXX` (11 chars, above the 8-char minimum). Returned once in
 * the API response; never stored or logged.
 */
export function generateTempPassword(): string {
  const group = () =>
    Array.from({ length: 3 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(
      "",
    );
  return `${group()}-${group()}-${group()}`;
}
