import type { SafeFetchError } from "./errors.js";

/**
 * Successful result returned by `safeFetch`.
 */
export type SafeFetchSuccess<T> = {
	readonly ok: true;
	readonly data: T;
	readonly response: Response;
};

/**
 * Failed result returned by `safeFetch`.
 */
export type SafeFetchFailure = {
	readonly ok: false;
	readonly error: SafeFetchError;
	readonly response: Response | undefined;
};

/**
 * Discriminated union returned by `safeFetch`.
 */
export type SafeFetchResult<T> = SafeFetchSuccess<T> | SafeFetchFailure;

/**
 * Standard Schema v1 validation issue.
 * Compatible with Zod, Valibot, ArkType, and any Standard Schema v1 library.
 */
export interface StandardSchemaV1Issue {
	readonly message: string;
	readonly path?: ReadonlyArray<PropertyKey | { readonly key: PropertyKey }>;
}

/**
 * Standard Schema v1 validation result.
 */
export type StandardSchemaV1Result<Output> =
	| { readonly value: Output; readonly issues?: undefined }
	| { readonly issues: ReadonlyArray<StandardSchemaV1Issue> };

/**
 * Minimal zero-dependency Standard Schema v1 interface.
 */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
	readonly "~standard": {
		readonly version: 1;
		readonly vendor: string;
		readonly validate: (
			value: unknown,
		) =>
			| StandardSchemaV1Result<Output>
			| Promise<StandardSchemaV1Result<Output>>;
		readonly types?: {
			readonly input: Input;
			readonly output: Output;
		};
	};
}

/**
 * Infers the output type of a Standard Schema v1 instance.
 */
export type InferSchemaOutput<S extends StandardSchemaV1> = NonNullable<
	S["~standard"]["types"]
>["output"];

/**
 * Response body parsing strategy.
 */
export type ParseAs = "auto" | "json" | "text" | "blob" | "arrayBuffer" | "raw";

/**
 * Context passed to the `onRetry` hook before sleeping for the next attempt.
 */
export interface RetryContext {
	readonly attempt: number;
	readonly delayMs: number;
	readonly error: SafeFetchError;
}

/**
 * Retry configuration for transient failures.
 */
export interface RetryOptions {
	/** Maximum number of retry attempts after the initial request. Default: `0` */
	retries?: number | undefined;
	/** Base delay in ms for exponential backoff. Default: `300` */
	delayMs?: number | undefined;
	/** Maximum backoff cap in ms. Default: `10_000` */
	maxDelayMs?: number | undefined;
	/** HTTP status codes eligible for retry. Default: `[408, 429, 500, 502, 503, 504]` */
	retryOnStatuses?: readonly number[] | undefined;
	/** HTTP methods eligible for retry. Default: `["GET", "HEAD", "OPTIONS", "PUT", "DELETE"]` */
	retryOnMethods?: readonly string[] | undefined;
	/** Respect HTTP `Retry-After` header when present. Default: `true` */
	respectRetryAfter?: boolean | undefined;
	/** Optional hook fired before sleeping for a retry attempt. */
	onRetry?: ((context: RetryContext) => void) | undefined;
}

/**
 * Query parameter map appended to the request URL.
 * `null` and `undefined` values are automatically omitted.
 */
export type QueryParams = Record<
	string,
	string | number | boolean | null | undefined
>;

/**
 * Request options accepted by `safeFetch` and client methods.
 */
export interface SafeFetchOptions<
	TSchema extends StandardSchemaV1 | undefined = undefined,
> extends Omit<RequestInit, "body"> {
	body?: RequestInit["body"] | undefined;
	/** Shorthand: serializes value with `JSON.stringify` and sets `Content-Type: application/json`. */
	json?: unknown;
	/** Query parameters appended to the URL (`null`/`undefined` values are skipped). */
	params?: QueryParams | undefined;
	/** Base URL prepended to relative paths. */
	baseURL?: string | undefined;
	/** Per-attempt timeout in milliseconds. */
	timeoutMs?: number | undefined;
	/** Number of retries or detailed retry configuration. */
	retries?: number | RetryOptions | undefined;
	/** Response parsing strategy. Default: `"auto"` */
	parseAs?: ParseAs | undefined;
	/** Optional Standard Schema (Zod, Valibot, ArkType) for runtime validation. */
	schema?: TSchema;
	/** Custom fetch implementation (useful for testing or custom runtimes). */
	fetch?: typeof globalThis.fetch | undefined;
}

/**
 * Options for HTTP shorthand methods (`get`, `post`, `put`, `patch`, `delete`).
 */
export type SafeFetchMethodOptions<
	TSchema extends StandardSchemaV1 | undefined = undefined,
> = Omit<SafeFetchOptions<TSchema>, "method">;

/**
 * Default configuration accepted by `createSafeFetch`.
 */
export type SafeFetchClientConfig = Omit<
	SafeFetchOptions<undefined>,
	"body" | "json" | "method" | "params" | "schema" | "signal"
>;

/**
 * Callable `safeFetch` client interface with `orThrow` and HTTP method helpers.
 */
export interface SafeFetchClient {
	<TSchema extends StandardSchemaV1>(
		input: string | URL,
		options: SafeFetchOptions<TSchema> & { schema: TSchema },
	): Promise<SafeFetchResult<InferSchemaOutput<TSchema>>>;
	<T = unknown>(
		input: string | URL,
		options?: SafeFetchOptions<undefined>,
	): Promise<SafeFetchResult<T>>;

	/**
	 * Executes the request and returns parsed data directly, throwing a `SafeFetchError` on failure.
	 */
	orThrow: {
		<TSchema extends StandardSchemaV1>(
			input: string | URL,
			options: SafeFetchOptions<TSchema> & { schema: TSchema },
		): Promise<InferSchemaOutput<TSchema>>;
		<T = unknown>(
			input: string | URL,
			options?: SafeFetchOptions<undefined>,
		): Promise<T>;
	};

	get: {
		<TSchema extends StandardSchemaV1>(
			input: string | URL,
			options: SafeFetchMethodOptions<TSchema> & { schema: TSchema },
		): Promise<SafeFetchResult<InferSchemaOutput<TSchema>>>;
		<T = unknown>(
			input: string | URL,
			options?: SafeFetchMethodOptions<undefined>,
		): Promise<SafeFetchResult<T>>;
	};

	post: {
		<TSchema extends StandardSchemaV1>(
			input: string | URL,
			options: SafeFetchMethodOptions<TSchema> & { schema: TSchema },
		): Promise<SafeFetchResult<InferSchemaOutput<TSchema>>>;
		<T = unknown>(
			input: string | URL,
			options?: SafeFetchMethodOptions<undefined>,
		): Promise<SafeFetchResult<T>>;
	};

	put: {
		<TSchema extends StandardSchemaV1>(
			input: string | URL,
			options: SafeFetchMethodOptions<TSchema> & { schema: TSchema },
		): Promise<SafeFetchResult<InferSchemaOutput<TSchema>>>;
		<T = unknown>(
			input: string | URL,
			options?: SafeFetchMethodOptions<undefined>,
		): Promise<SafeFetchResult<T>>;
	};

	patch: {
		<TSchema extends StandardSchemaV1>(
			input: string | URL,
			options: SafeFetchMethodOptions<TSchema> & { schema: TSchema },
		): Promise<SafeFetchResult<InferSchemaOutput<TSchema>>>;
		<T = unknown>(
			input: string | URL,
			options?: SafeFetchMethodOptions<undefined>,
		): Promise<SafeFetchResult<T>>;
	};

	delete: {
		<TSchema extends StandardSchemaV1>(
			input: string | URL,
			options: SafeFetchMethodOptions<TSchema> & { schema: TSchema },
		): Promise<SafeFetchResult<InferSchemaOutput<TSchema>>>;
		<T = unknown>(
			input: string | URL,
			options?: SafeFetchMethodOptions<undefined>,
		): Promise<SafeFetchResult<T>>;
	};
}
