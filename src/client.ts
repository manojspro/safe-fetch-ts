//Core execution engine (executeFetch), response auto-parser, AbortSignal + timeout composition, and createSafeFetch factory.
import {
	AbortError,
	HttpError,
	NetworkError,
	ParseError,
	type SafeFetchError,
	TimeoutError,
	ValidationError,
} from "./errors.js";
import {
	abortableSleep,
	computeRetryDelayMs,
	normalizeRetryOptions,
	shouldRetry,
} from "./retry.js";
import type {
	ParseAs,
	QueryParams,
	SafeFetchClient,
	SafeFetchClientConfig,
	SafeFetchOptions,
	SafeFetchResult,
	StandardSchemaV1,
} from "./types.js";

const JSON_CONTENT_TYPE_RE = /application\/([a-z0-9.+-]+\+)?json/i;
const ABSOLUTE_URL_RE = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//;
const EMPTY_BODY_STATUSES = new Set([204, 205, 304]);

function buildUrl(
	input: string | URL,
	baseURL?: string,
	params?: QueryParams,
): string {
	let urlStr = input instanceof URL ? input.toString() : input;

	if (baseURL && !ABSOLUTE_URL_RE.test(urlStr)) {
		const normalizedBase = baseURL.replace(/\/+$/, "");
		const normalizedPath = urlStr.replace(/^\/+/, "");
		urlStr = normalizedPath
			? `${normalizedBase}/${normalizedPath}`
			: normalizedBase;
	}

	if (!params) {
		return urlStr;
	}

	const entries = Object.entries(params).filter(
		([, value]) => value !== undefined && value !== null,
	);
	if (entries.length === 0) {
		return urlStr;
	}

	const isAbsolute = ABSOLUTE_URL_RE.test(urlStr);
	const dummyOrigin = "http://safe-fetch.local";
	const parsed = new URL(urlStr, isAbsolute ? undefined : dummyOrigin);

	for (const [key, value] of entries) {
		parsed.searchParams.set(key, String(value));
	}

	if (isAbsolute) {
		return parsed.toString();
	}

	return `${parsed.pathname}${parsed.search}${parsed.hash}`;
}

function mergeHeaders(
	baseHeaders?: HeadersInit,
	requestHeaders?: HeadersInit,
): Headers {
	const merged = new Headers(baseHeaders);
	if (requestHeaders) {
		const overrides = new Headers(requestHeaders);
		overrides.forEach((value, key) => {
			merged.set(key, value);
		});
	}
	return merged;
}

async function parseErrorBody(response: Response): Promise<unknown> {
	if (EMPTY_BODY_STATUSES.has(response.status)) {
		return undefined;
	}

	try {
		const text = await response.text();
		if (text.length === 0) {
			return undefined;
		}
		const contentType = response.headers.get("content-type") ?? "";
		if (JSON_CONTENT_TYPE_RE.test(contentType)) {
			try {
				return JSON.parse(text);
			} catch {
				return text;
			}
		}
		return text;
	} catch {
		return undefined;
	}
}

async function parseSuccessBody(
	response: Response,
	method: string,
	parseAs: ParseAs,
): Promise<unknown> {
	if (parseAs === "raw") {
		return response;
	}

	if (
		method === "HEAD" ||
		EMPTY_BODY_STATUSES.has(response.status) ||
		response.headers.get("content-length") === "0"
	) {
		return undefined;
	}

	if (parseAs === "blob") {
		return response.blob();
	}

	if (parseAs === "arrayBuffer") {
		return response.arrayBuffer();
	}

	if (parseAs === "text") {
		return response.text();
	}

	const contentType = response.headers.get("content-type") ?? "";
	const shouldParseJson =
		parseAs === "json" || JSON_CONTENT_TYPE_RE.test(contentType);

	const rawText = await response.text();
	if (!shouldParseJson) {
		return rawText;
	}

	if (rawText.length === 0) {
		return undefined;
	}

	try {
		return JSON.parse(rawText);
	} catch (cause) {
		throw new ParseError(
			"Failed to parse JSON response",
			response,
			rawText,
			cause,
		);
	}
}

async function executeAttempt<T>(
	url: string,
	method: string,
	fetchInit: RequestInit,
	fetchImpl: typeof globalThis.fetch,
	parseAs: ParseAs,
	schema: StandardSchemaV1 | undefined,
	timeoutMs: number | undefined,
	callerSignal: AbortSignal | undefined,
): Promise<SafeFetchResult<T>> {
	if (callerSignal?.aborted) {
		return {
			ok: false,
			error: new AbortError(callerSignal.reason),
			response: undefined,
		};
	}

	const controller =
		timeoutMs !== undefined || callerSignal !== undefined
			? new AbortController()
			: undefined;

	let timedOut = false;
	let timer: ReturnType<typeof setTimeout> | undefined;

	const onCallerAbort = () => {
		controller?.abort(callerSignal?.reason);
	};

	if (controller) {
		if (callerSignal) {
			callerSignal.addEventListener("abort", onCallerAbort, { once: true });
		}
		if (timeoutMs !== undefined) {
			timer = setTimeout(() => {
				timedOut = true;
				controller.abort();
			}, timeoutMs);
		}
	}

	const cleanup = () => {
		if (timer !== undefined) {
			clearTimeout(timer);
		}
		if (callerSignal) {
			callerSignal.removeEventListener("abort", onCallerAbort);
		}
	};

	let response: Response;
	try {
		const attemptInit: RequestInit = controller
			? { ...fetchInit, signal: controller.signal }
			: fetchInit;
		response = await fetchImpl(url, attemptInit);
	} catch (cause) {
		cleanup();
		if (timedOut && timeoutMs !== undefined) {
			return {
				ok: false,
				error: new TimeoutError(timeoutMs, cause),
				response: undefined,
			};
		}
		if (callerSignal?.aborted) {
			return {
				ok: false,
				error: new AbortError(callerSignal.reason ?? cause),
				response: undefined,
			};
		}
		const message =
			cause instanceof Error ? cause.message : "Network request failed";
		return {
			ok: false,
			error: new NetworkError(message, cause),
			response: undefined,
		};
	}

	if (!response.ok) {
		const errorBody = await parseErrorBody(response);
		cleanup();
		return {
			ok: false,
			error: new HttpError(response, errorBody),
			response,
		};
	}

	let parsedData: unknown;
	try {
		parsedData = await parseSuccessBody(response, method, parseAs);
	} catch (cause) {
		cleanup();
		if (cause instanceof ParseError) {
			return { ok: false, error: cause, response };
		}
		if (timedOut && timeoutMs !== undefined) {
			return {
				ok: false,
				error: new TimeoutError(timeoutMs, cause),
				response,
			};
		}
		if (callerSignal?.aborted) {
			return {
				ok: false,
				error: new AbortError(callerSignal.reason ?? cause),
				response,
			};
		}
		const message =
			cause instanceof Error ? cause.message : "Failed to read response body";
		return {
			ok: false,
			error: new ParseError(message, response, undefined, cause),
			response,
		};
	}

	cleanup();

	if (schema) {
		const validation = await schema["~standard"].validate(parsedData);
		if (validation.issues) {
			return {
				ok: false,
				error: new ValidationError(response, validation.issues, parsedData),
				response,
			};
		}
		return {
			ok: true,
			data: validation.value as T,
			response,
		};
	}

	return {
		ok: true,
		data: parsedData as T,
		response,
	};
}

async function runSafeFetch<T>(
	input: string | URL,
	options: SafeFetchOptions<StandardSchemaV1 | undefined> = {},
	defaults: SafeFetchClientConfig = {},
): Promise<SafeFetchResult<T>> {
	const {
		baseURL = defaults.baseURL,
		params,
		json,
		timeoutMs = defaults.timeoutMs,
		retries = defaults.retries,
		parseAs = defaults.parseAs ?? "auto",
		schema,
		fetch: customFetch = defaults.fetch,
		headers: requestHeaders,
		signal: callerSignal,
		method: rawMethod,
		body: rawBody,
		...restInit
	} = options;

	const fetchImpl = customFetch ?? globalThis.fetch;
	const method = (rawMethod ?? "GET").toUpperCase();
	const url = buildUrl(input, baseURL, params);
	const headers = mergeHeaders(defaults.headers, requestHeaders);

	let body = rawBody;
	if (json !== undefined) {
		body = JSON.stringify(json);
		if (!headers.has("content-type")) {
			headers.set("content-type", "application/json");
		}
	}

	const fetchInit: RequestInit = {
		...restInit,
		method,
		headers,
	};
	if (body !== undefined) {
		fetchInit.body = body;
	}

	const retryConfig = normalizeRetryOptions(retries);
	const activeSignal = callerSignal ?? undefined;

	for (let attempt = 0; ; attempt++) {
		const result = await executeAttempt<T>(
			url,
			method,
			fetchInit,
			fetchImpl,
			parseAs,
			schema,
			timeoutMs,
			activeSignal,
		);

		if (result.ok) {
			return result;
		}

		const canRetry =
			attempt < retryConfig.retries &&
			shouldRetry(result.error, method, retryConfig);

		if (!canRetry) {
			return result;
		}

		const delayMs = computeRetryDelayMs(attempt, result.error, retryConfig);
		retryConfig.onRetry?.({
			attempt: attempt + 1,
			delayMs,
			error: result.error,
		});

		try {
			await abortableSleep(delayMs, activeSignal);
		} catch (sleepError) {
			const error: SafeFetchError =
				sleepError instanceof AbortError
					? sleepError
					: new AbortError(sleepError);
			return { ok: false, error, response: undefined };
		}
	}
}

/**
 * Creates a reusable `safeFetch` client with shared default configuration
 * (`baseURL`, `headers`, `timeoutMs`, `retries`, `parseAs`, `fetch`).
 */
export function createSafeFetch(
	defaults: SafeFetchClientConfig = {},
): SafeFetchClient {
	const client = ((
		input: string | URL,
		options?: SafeFetchOptions<StandardSchemaV1 | undefined>,
	) => runSafeFetch(input, options, defaults)) as SafeFetchClient;

	client.orThrow = (async (
		input: string | URL,
		options?: SafeFetchOptions<StandardSchemaV1 | undefined>,
	) => {
		const result = await runSafeFetch(input, options, defaults);
		if (!result.ok) {
			throw result.error;
		}
		return result.data;
	}) as SafeFetchClient["orThrow"];

	const createMethod =
		(method: string) =>
		(
			input: string | URL,
			options?: SafeFetchOptions<StandardSchemaV1 | undefined>,
		) =>
			runSafeFetch(input, { ...options, method }, defaults);

	client.get = createMethod("GET") as SafeFetchClient["get"];
	client.post = createMethod("POST") as SafeFetchClient["post"];
	client.put = createMethod("PUT") as SafeFetchClient["put"];
	client.patch = createMethod("PATCH") as SafeFetchClient["patch"];
	client.delete = createMethod("DELETE") as SafeFetchClient["delete"];

	return client;
}

/**
 * Default zero-dependency `safeFetch` instance.
 */
export const safeFetch: SafeFetchClient = createSafeFetch();
