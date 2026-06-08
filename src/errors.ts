/**
 * Typed errors. Every rejection from the public API is an {@link OmnistonPayError}
 * carrying a stable {@link OmnistonPayErrorCode} so integrators can branch on the
 * code instead of parsing messages.
 */

export type OmnistonPayErrorCode =
  /** Amount is empty, non-numeric, or ≤ 0. */
  | "INVALID_AMOUNT"
  /** A token id passed to the SDK is not in the catalogue. */
  | "UNKNOWN_TOKEN"
  /** Recipient/sender address is malformed for its chain. */
  | "INVALID_ADDRESS"
  /** No resolver could fill the route right now (e.g. cross-chain liquidity). */
  | "NO_LIQUIDITY"
  /** The resolver network did not answer within the timeout. */
  | "QUOTE_TIMEOUT"
  /** The route itself is not supported (e.g. cross-chain output). */
  | "UNSUPPORTED_ROUTE"
  /** Omniston rejected the transaction/order build. */
  | "BUILD_FAILED"
  /** WebSocket/transport failure talking to Omniston. */
  | "NETWORK"
  /** Catch-all for unexpected failures. */
  | "UNKNOWN";

export class OmnistonPayError extends Error {
  readonly code: OmnistonPayErrorCode;
  /** The original error, when this wraps one. */
  readonly cause?: unknown;

  constructor(code: OmnistonPayErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = "OmnistonPayError";
    this.code = code;
    this.cause = cause;
    // Keep prototype chain correct when targeting ES5/transpiled output.
    Object.setPrototypeOf(this, OmnistonPayError.prototype);
  }

  static is(value: unknown): value is OmnistonPayError {
    return value instanceof OmnistonPayError;
  }
}

/** Map an arbitrary thrown value into an OmnistonPayError with a best-guess code. */
export function toOmnistonPayError(err: unknown, fallback: OmnistonPayErrorCode = "UNKNOWN"): OmnistonPayError {
  if (OmnistonPayError.is(err)) return err;
  const message = err instanceof Error ? err.message : String(err);
  let code: OmnistonPayErrorCode = fallback;
  if (/no resolver|no quote|noQuote/i.test(message)) code = "NO_LIQUIDITY";
  else if (/timed out|timeout/i.test(message)) code = "QUOTE_TIMEOUT";
  else if (/socket|network|connection|disconnect/i.test(message)) code = "NETWORK";
  return new OmnistonPayError(code, message, err);
}
