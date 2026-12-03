import { afterEach, describe, expect, it, vi } from "vitest";
import {
	AbortError,
	HttpError,
	isSafeFetchError,
	NetworkError,
	ParseError,
	type StandardSchemaV1,
	safeFetch,
	TimeoutError,
	ValidationError,
} from "../src/index";

afterEach(() => {
	vi.useRealTimers();
});

describe("error handling & discriminated union", () => {
	it("returns HttpError with parsed JSON body on non-2xx responses", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ code: "ERR_BAD_INPUT" }), {
				status: 400,
				statusText: "Bad Request",
				headers: { "content-type": "application/json" },
			}),
		);
		const res = await safeFetch("https://api.example.com/fail", {
			fetch: mockFetch,
		});
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.type).toBe("http");
			expect(res.error).toBeInstanceOf(HttpError);
			expect(isSafeFetchError(res.error)).toBe(true);
			if (res.error.type === "http") {
				expect(res.error.status).toBe(400);
				expect(res.error.statusText).toBe("Bad Request");
				expect(res.error.body).toEqual({ code: "ERR_BAD_INPUT" });
			}
		}
	});

	it("does not crash when a 500 response claims application/json but returns HTML", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response("<html>500 Internal Server Error</html>", {
				status: 500,
				headers: { "content-type": "application/json" },
			}),
		);
		const res = await safeFetch("https://api.example.com/boom", {
			fetch: mockFetch,
		});
		expect(res.ok).toBe(false);
		if (!res.ok && res.error.type === "http") {
			expect(res.error.status).toBe(500);
			expect(res.error.body).toBe("<html>500 Internal Server Error</html>");
		}
	});

	it("returns ParseError when a 200 JSON response has malformed JSON", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response("{invalid-json}", {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		const res = await safeFetch("https://api.example.com/bad-json", {
			fetch: mockFetch,
		});
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.type).toBe("parse");
			expect(res.error).toBeInstanceOf(ParseError);
			if (res.error.type === "parse") {
				expect(res.error.rawBody).toBe("{invalid-json}");
				expect(res.response?.status).toBe(200);
			}
		}
	});

	it("return NetworkError when fetch rejects", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockRejectedValue(new TypeError("Failed to fetch"));
		const res = await safeFetch("https://apis.example.com/offline", {
			fetch: mockFetch,
		});
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.type).toBe("network");
			expect(res.error).toBeInstanceOf(NetworkError);
			expect(res.error.message).toBe("Failed to fetch");
			expect(res.response).toBeUndefined();
		}
		expect(isSafeFetchError(new Error("plain"))).toBe(false);
	});
});

describe("timeouts & Abort", () => {
	it("returns TimeoutError when timeoutMs elapses", async () => {
		vi.useFakeTimers();

		const mockFetch = vi.fn<typeof fetch>().mockImplementation(
			(_url, init) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						reject(new DOMException("Aborted", "AbortError"));
					});
				}),
		);
		const promise = safeFetch("https://api.example.com/slow", {
			timeoutMs: 200,
			fetch: mockFetch,
		});

		await vi.advanceTimersByTimeAsync(250);
		const res = await promise;

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.type).toBe("timeout");
			expect(res.error).toBeInstanceOf(TimeoutError);
			if (res.error.type === "timeout") {
				expect(res.error.timeoutMs).toBe(200);
			}
		}
	});

	it("returns AbortError when caller signal is already aborted or aborts mid-flight", async () => {
		const alreadyAborted = new AbortController();
		alreadyAborted.abort("cancelled early");

		const mockFetch = vi.fn<typeof fetch>();
		const res1 = await safeFetch("https://api.example.com/a", {
			signal: alreadyAborted.signal,
			fetch: mockFetch,
		});

		expect(mockFetch).not.toHaveBeenCalled();
		expect(res1.ok).toBe(false);
		if (!res1.ok) {
			expect(res1.error.type).toBe("abort");
			expect(res1.error).toBeInstanceOf(AbortError);
		}
		const controller = new AbortController();
		const hangingFetch = vi.fn<typeof fetch>().mockImplementation(
			(_url, init) =>
				new Promise<Response>((_resolve, reject) => {
					init?.signal?.addEventListener("abort", () => {
						reject(new DOMException("Aborted", "AbortError"));
					});
				}),
		);
		const p = safeFetch("https://api.example.com/b", {
			signal: controller.signal,
			timeoutMs: 5_000,
			fetch: hangingFetch,
		});
		controller.abort("user cancelled");
		const res2 = await p;

		expect(res2.ok).toBe(false);
		if (!res2.ok) {
			expect(res2.error.type).toBe("abort");
		}
	});
});

describe("Standard Schema v1 validation", () => {
	const userSchema: StandardSchemaV1<unknown, { id: number; name: string }> = {
		"~standard": {
			version: 1,
			vendor: "test-schema",
			validate(value) {
				if (
					typeof value === "object" &&
					value != null &&
					"id" in value &&
					typeof value.id === "number" &&
					"name" in value &&
					typeof value.name === "string"
				) {
					return { value: { id: value.id, name: value.name.trim() } };
				}
				return {
					issues: [{ message: "Expected {id:number, name: string}" }],
				};
			},
		},
	};

	it("returns validated & transformed output on schema success", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ id: 7, name: "  Manoj  " }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);

		const res = await safeFetch("https://api.example.com/user", {
			schema: userSchema,
			fetch: mockFetch,
		});

		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data).toEqual({ id: 7, name: "Manoj" });
		}
	});

	it("returns ValidationError with issues and raw data on schema failure (including async schemas)", async () => {
		const asyncSchema: StandardSchemaV1<unknown, string> = {
			"~standard": {
				version: 1,
				vendor: "async-test",
				async validate(value) {
					if (typeof value === "string") {
						return { value };
					}
					return { issues: [{ message: "Must be string", path: ["root"] }] };
				},
			},
		};

		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ id: "wrong" }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);

		const res = await safeFetch("https://api.example.com/user", {
			schema: asyncSchema,
			fetch: mockFetch,
		});

		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.error.type).toBe("validation");
			expect(res.error).toBeInstanceOf(ValidationError);
			if (res.error.type === "validation") {
				expect(res.error.issues).toHaveLength(1);
				expect(res.error.issues[0]?.message).toBe("Must be string");
				expect(res.error.data).toEqual({ id: "wrong" });
			}
		}
	});
});
