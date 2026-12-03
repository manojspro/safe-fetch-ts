//6 error classes extending Error (with readonly type discriminants) + isSafeFetchError() guard.
import type { StandardSchemaV1Issue } from "./types.js";

/**
 * Base class for all `safe-fetch-ts` errors.
 */
export abstract class SafeFetchBaseError extends Error {
	abstract readonly type:
		| "http"
		| "network"
		| "timeout"
		| "abort"
		| "parse"
		| "validation";

	constructor(message: string, cause?: unknown) {
		super(message, cause !== undefined ? { cause } : undefined);
		this.name = new.target.name;
	}
}

/**
 * Returned/thrown when the server responds with a non-2xx HTTP status code.
 */
export class HttpError extends SafeFetchBaseError {
	readonly type = "http" as const;
	readonly status: number;
	readonly statusText: string;
	readonly response: Response;
	readonly body: unknown;

	constructor(response: Response, body: unknown) {
		const statusLabel = response.statusText
			? `${response.status} ${response.statusText}`
			: `${response.status}`;
		super(`HTTP Error: ${statusLabel}`);
		this.status = response.status;
		this.statusText = response.statusText;
		this.response = response;
		this.body = body;
	}
}

/**
 * Returned/thrown on network-level failures (DNS error, offline, CORS, connection reset).
 */
export class NetworkError extends SafeFetchBaseError {
	readonly type = "network" as const;

	constructor(message: string, cause?: unknown) {
		super(message, cause);
	}
}

/**
 * Returned/thrown when a request attempt exceeds `timeoutMs`.
 */
export class TimeoutError extends SafeFetchBaseError {
	readonly type = "timeout" as const;
	readonly timeoutMs: number;

	constructor(timeoutMs: number, cause?: unknown) {
		super(`Request timed out after ${timeoutMs}ms`, cause);
		this.timeoutMs = timeoutMs;
	}
}

/**
 * Returned/thrown when the caller-provided `AbortSignal` aborts the request.
 */
export class AbortError extends SafeFetchBaseError {
	readonly type = "abort" as const;

	constructor(cause?: unknown) {
		super("Request was aborted", cause);
	}
}

/**
 * Returned/thrown when parsing the response body fails (e.g., malformed JSON).
 */
export class ParseError extends SafeFetchBaseError {
	readonly type = "parse" as const;
	readonly response: Response;
	readonly rawBody: string | undefined;

	constructor(
		message: string,
		response: Response,
		rawBody?: string,
		cause?: unknown,
	) {
		super(message, cause);
		this.response = response;
		this.rawBody = rawBody;
	}
}

/**
 * Returned/thrown when Standard Schema validation fails on the parsed response body.
 */
export class ValidationError extends SafeFetchBaseError {
	readonly type = "validation" as const;
	readonly response: Response;
	readonly issues: ReadonlyArray<StandardSchemaV1Issue>;
	readonly data: unknown;

	constructor(
		response: Response,
		issues: ReadonlyArray<StandardSchemaV1Issue>,
		data: unknown,
	) {
		const summary =
			issues.length > 0
				? issues.map((issue) => issue.message).join("; ")
				: "Schema validation failed";
		super(`Validation Error: ${summary}`);
		this.response = response;
		this.issues = issues;
		this.data = data;
	}
}

/**
 * Discriminated union of all errors produced by `safe-fetch-ts`.
 */
export type SafeFetchError =
	| HttpError
	| NetworkError
	| TimeoutError
	| AbortError
	| ParseError
	| ValidationError;

/**
 * Runtime type guard for narrowing unknown thrown values to `SafeFetchError`.
 */
export function isSafeFetchError(error: unknown): error is SafeFetchError {
	return error instanceof SafeFetchBaseError;
}
