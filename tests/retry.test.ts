import { afterEach, describe, expect, it, vi } from "vitest";
import { safeFetch } from "../src/index.js";
import { parseRetryAfterMs } from "../src/retry.js";

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("retry logic & Retry-After", () => {
	it("retries transient 503 responses and succeeds on subsequent attempt", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response("busy", { status: 503 }))
			.mockResolvedValueOnce(new Response("still busy", { status: 503 }))
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ ok: true }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);

		const onRetry = vi.fn();

		const res = await safeFetch<{ ok: boolean }>("https://api.example.com/r", {
			retries: { retries: 2, delayMs: 1, maxDelayMs: 10, onRetry },
			fetch: mockFetch,
		});

		expect(res.ok).toBe(true);
		expect(mockFetch).toHaveBeenCalledTimes(3);
		expect(onRetry).toHaveBeenCalledTimes(2);
		expect(onRetry.mock.calls[0]?.[0]?.attempt).toBe(1);
		expect(onRetry.mock.calls[1]?.[0]?.attempt).toBe(2);
	});

	it("does not retry non-idempotent POST requests by default or 404 responses", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response("err", { status: 500 }))
			.mockResolvedValueOnce(new Response("not found", { status: 404 }));

		const postRes = await safeFetch.post("https://api.example.com/orders", {
			retries: 3,
			fetch: mockFetch,
		});
		expect(postRes.ok).toBe(false);
		expect(mockFetch).toHaveBeenCalledTimes(1);

		const getRes = await safeFetch.get("https://api.example.com/missing", {
			retries: 3,
			fetch: mockFetch,
		});
		expect(getRes.ok).toBe(false);
		expect(mockFetch).toHaveBeenCalledTimes(2);
	});

	it("respects Retry-After delta-seconds header and caps at maxDelayMs", async () => {
		vi.useFakeTimers();

		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				new Response("rate limited", {
					status: 429,
					headers: { "Retry-After": "2" },
				}),
			)
			.mockResolvedValueOnce(new Response("ok", { status: 200 }));

		const onRetry = vi.fn();

		const promise = safeFetch("https://api.example.com/rate", {
			retries: { retries: 1, maxDelayMs: 5_000, onRetry },
			fetch: mockFetch,
		});

		await vi.advanceTimersByTimeAsync(2_000);
		const res = await promise;

		expect(res.ok).toBe(true);
		expect(onRetry).toHaveBeenCalledWith(
			expect.objectContaining({ attempt: 1, delayMs: 2_000 }),
		);
	});

	it("parses Retry-After as delta-seconds, HTTP-date, or returns null on invalid values", () => {
		expect(parseRetryAfterMs(null)).toBeNull();
		expect(parseRetryAfterMs("5")).toBe(5_000);
		expect(parseRetryAfterMs("not-a-date")).toBeNull();

		const futureDate = new Date(Date.now() + 3_000).toUTCString();
		const parsed = parseRetryAfterMs(futureDate);
		expect(parsed).not.toBeNull();
		expect(parsed ?? 0).toBeGreaterThanOrEqual(1_000);
		expect(parsed ?? 0).toBeLessThanOrEqual(4_000);
	});

	it("aborts immediately with AbortError if caller aborts during retry sleep", async () => {
		vi.useFakeTimers();

		const controller = new AbortController();
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response("rate limited", {
				status: 429,
				headers: { "Retry-After": "5" },
			}),
		);

		const promise = safeFetch("https://api.example.com/abort-retry", {
			retries: { retries: 2, maxDelayMs: 10_000 },
			signal: controller.signal,
			fetch: mockFetch,
		});

		await vi.advanceTimersByTimeAsync(50);
		controller.abort("stop retrying");

		const res = await promise;
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.type).toBe("abort");
		}
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	it("retries on NetworkError when retries > 0", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockRejectedValueOnce(new TypeError("connection reset"))
			.mockResolvedValueOnce(new Response("recovered", { status: 200 }));

		const res = await safeFetch<string>("https://api.example.com/flaky", {
			retries: { retries: 1, delayMs: 0 },
			fetch: mockFetch,
		});

		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data).toBe("recovered");
		}
		expect(mockFetch).toHaveBeenCalledTimes(2);
	});
});
