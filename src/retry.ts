//Retryable status/method rules, Retry-After header parser (seconds & HTTP-date), exponential backoff with full jitter, and abortable sleep.
import { AbortError, HttpError, type SafeFetchError } from "./errors.js";
import type { RetryContext, RetryOptions } from "./types.js";

export const DEFAULT_RETRY_STATUSES: readonly number[] = [
	408, 429, 500, 502, 503, 504,
];

export const DEFAULT_RETRY_METHODS: readonly string[] = [
	"GET",
	"HEAD",
	"OPTIONS",
	"PUT",
	"DELETE",
];

export interface NormalizedRetryOptions {
	readonly retries: number;
	readonly delayMs: number;
	readonly maxDelayMs: number;
	readonly retryOnStatuses: readonly number[];
	readonly retryOnMethods: readonly string[];
	readonly respectRetryAfter: boolean;
	readonly onRetry: ((context: RetryContext) => void) | undefined;
}

export function normalizeRetryOptions(
	input: number | RetryOptions | undefined,
): NormalizedRetryOptions {
	if (input === undefined) {
		return {
			retries: 0,
			delayMs: 300,
			maxDelayMs: 10_000,
			retryOnStatuses: DEFAULT_RETRY_STATUSES,
			retryOnMethods: DEFAULT_RETRY_METHODS,
			respectRetryAfter: true,
			onRetry: undefined,
		};
	}

	if (typeof input === "number") {
		return {
			retries: Math.max(0, Math.floor(input)),
			delayMs: 300,
			maxDelayMs: 10_000,
			retryOnStatuses: DEFAULT_RETRY_STATUSES,
			retryOnMethods: DEFAULT_RETRY_METHODS,
			respectRetryAfter: true,
			onRetry: undefined,
		};
	}

	return {
		retries: Math.max(0, Math.floor(input.retries ?? 0)),
		delayMs: Math.max(0, input.delayMs ?? 300),
		maxDelayMs: Math.max(0, input.maxDelayMs ?? 10_000),
		retryOnStatuses: input.retryOnStatuses ?? DEFAULT_RETRY_STATUSES,
		retryOnMethods: (input.retryOnMethods ?? DEFAULT_RETRY_METHODS).map((m) =>
			m.toUpperCase(),
		),
		respectRetryAfter: input.respectRetryAfter ?? true,
		onRetry: input.onRetry,
	};
}

/**
 * Parses the HTTP `Retry-After` header (delta-seconds or HTTP-date) into milliseconds.
 */
export function parseRetryAfterMs(headerValue: string | null): number | null {
	if (!headerValue) {
		return null;
	}

	const trimmed = headerValue.trim();
	if (/^\d+$/.test(trimmed)) {
		return Number(trimmed) * 1000;
	}

	const dateMs = Date.parse(trimmed);
	if (!Number.isNaN(dateMs)) {
		return Math.max(0, dateMs - Date.now());
	}

	return null;
}

/**
 * Determines whether a failed request attempt is eligible for retry.
 */
export function shouldRetry(
	error: SafeFetchError,
	method: string,
	options: NormalizedRetryOptions,
): boolean {
	if (!options.retryOnMethods.includes(method.toUpperCase())) {
		return false;
	}

	if (error.type === "network" || error.type === "timeout") {
		return true;
	}

	if (error.type === "http") {
		return options.retryOnStatuses.includes(error.status);
	}

	return false;
}

/**
 * Computes the delay before the next retry attempt using `Retry-After` or
 * exponential backoff with full jitter.
 */
export function computeRetryDelayMs(
	attempt: number,
	error: SafeFetchError,
	options: NormalizedRetryOptions,
): number {
	if (options.respectRetryAfter && error instanceof HttpError) {
		const retryAfterMs = parseRetryAfterMs(
			error.response.headers.get("retry-after"),
		);
		if (retryAfterMs !== null) {
			return Math.min(options.maxDelayMs, retryAfterMs);
		}
	}

	const exponential = Math.min(
		options.maxDelayMs,
		options.delayMs * 2 ** attempt,
	);
	return Math.round(Math.random() * exponential);
}

/**
 * Sleeps for `ms` milliseconds, rejecting with `AbortError` if `signal` aborts early.
 */
export function abortableSleep(
	ms: number,
	signal?: AbortSignal,
): Promise<void> {
	if (signal?.aborted) {
		return Promise.reject(new AbortError(signal.reason));
	}

	if (ms <= 0) {
		return Promise.resolve();
	}

	return new Promise((resolve, reject) => {
		const onAbort = () => {
			clearTimeout(timer);
			reject(new AbortError(signal?.reason));
		};

		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, ms);

		signal?.addEventListener("abort", onAbort, { once: true });
	});
}
