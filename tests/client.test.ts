import { describe, expect, it, vi } from "vitest";
import { createSafeFetch, HttpError, safeFetch } from "../src/index";

describe("safeFetch core & parsing", () => {
	it("auto-parses JSON responses", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ id: 1, name: "Manoj" }), {
				status: 200,
				headers: { "content-type": "application/json; charset=utf-8" },
			}),
		);
		const res = await safeFetch<{ id: number; name: string }>(
			"https://api.example.com/user",
			{ fetch: mockFetch },
		);
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data).toEqual({ id: 1, name: "Manoj" });
			expect(res.response.status).toBe(200);
		}
	});

	it("auto-parses vendor +json MIME types(e.g. application/vnd.api+json)", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/vnd.api+json" },
			}),
		);
		const res = await safeFetch<{ ok: boolean }>("https://api.example.com/v", {
			fetch: mockFetch,
		});
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data).toEqual({ ok: true });
		}
	});

	it("auto-parses plain text when content-type is now JSON", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockResolvedValue(
			new Response("png", {
				status: 200,
				headers: { "content-type": "text/plain" },
			}),
		);
		const res = await safeFetch<string>("https://api.example.com/ping", {
			fetch: mockFetch,
		});
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.data).toEqual("png");
		}
	});

	//handeld 204 No Content and empty JSON body without crashing
	it("handles 204 No and empty JSON bodies without crashing", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(new Response(null, { status: 204 }))
			.mockResolvedValueOnce(
				new Response("", {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			)
			.mockResolvedValueOnce(
				new Response(null, { status: 200, headers: { "content-length": "0" } }),
			);
		const r204 = await safeFetch("http://api.example.com/1", {
			fetch: mockFetch,
		});
		const rEmptyJson = await safeFetch("http://api.example.com/2", {
			fetch: mockFetch,
		});
		const rZeroLen = await safeFetch("http://api.example.com/3", {
			fetch: mockFetch,
		});

		expect(r204.ok && r204.data).toBeUndefined();
		expect(rEmptyJson.ok && rEmptyJson.data).toBeUndefined();
		expect(rZeroLen.ok && rZeroLen.data).toBeUndefined();
	});

	it("returns undefined for HEAD requests", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValue(new Response(null, { status: 200 }));
		const res = await safeFetch("http://api.exmaple.com/check", {
			method: "HEAD",
			fetch: mockFetch,
		});
		expect(res.ok).toBe(true);
		if (res.ok) expect(res.data).toBeUndefined();
	});

	//supports explicit parseAs modes(text, blob, arrayBuffer, raa)
	it("supports explicit parseAs mode(text, blob, arrayBuffer, raw)", async () => {
		const makeMock = () =>
			vi.fn<typeof fetch>().mockResolvedValue(
				new Response('{"a":1}', {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			);
		const textRes = await safeFetch<string>("http://api.example.com", {
			parseAs: "text",
			fetch: makeMock(),
		});
		expect(textRes.ok && textRes.data).toBe('{"a":1}');

		const blobRes = await safeFetch<Blob>("http://api.example.com", {
			parseAs: "blob",
			fetch: makeMock(),
		});
		expect(blobRes.ok && blobRes.data).toBeInstanceOf(Blob);

		const bufRes = await safeFetch<ArrayBuffer>("http://api.exmaple.com", {
			parseAs: "arrayBuffer",
			fetch: makeMock(),
		});
		expect(bufRes.ok && bufRes.data.byteLength).toBe(7);

		const rawRes = await safeFetch<Response>("http://api.example.com", {
			parseAs: "raw",
			fetch: makeMock(),
		});
		expect(rawRes.ok && rawRes.data).toBeInstanceOf(Response);
	});
});

describe("URL, params, json shorthand, and createSafeFetch", () => {
	it("joins baseURL cleanly, preserves absolute URLs, and skips null/undefined params", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockImplementation(async () => new Response("ok", { status: 200 }));

		const api = createSafeFetch({
			baseURL: "http://api.example.com/v1/",
			headers: { Authorization: "Bearer secret", "X-App": "web" },
			fetch: mockFetch,
		});

		await api.get("/users", {
			params: { page: 2, active: true, empty: null, skipped: undefined },
			headers: { "x-app": "mobile" },
		});

		const [calledUrl, calledInit] = mockFetch.mock.calls[0] ?? [];
		expect(calledUrl).toBe(
			"http://api.example.com/v1/users?page=2&active=true",
		);
		const headers = new Headers(calledInit?.headers);
		expect(headers.get("authorization")).toBe("Bearer secret");
		expect(headers.get("x-app")).toBe("mobile");

		//Absolute URL overrides basrUrl
		await api.get(new URL("https://other.exmaple.com/items"));
		expect(mockFetch.mock.calls[1]?.[0]).toBe(
			"https://other.exmaple.com/items",
		);

		//Relative Url with params and no BaseUrl
		await safeFetch("/local/path", {
			params: { q: "ts" },
			fetch: mockFetch,
		});
		expect(mockFetch.mock.calls[2]?.[0]).toBe("/local/path?q=ts");
	});

	it("serializes json shorthand and sets content-type only when not already provided", async () => {
		const mockFetch = vi.fn<typeof fetch>().mockImplementation(
			async () =>
				new Response("{}", {
					status: 201,
				}),
		);
		await safeFetch.post("https://api.example.com/items", {
			json: { title: "hello" },
			fetch: mockFetch,
		});

		const [, init1] = mockFetch.mock.calls[0] ?? [];
		expect(init1?.method).toBe("POST");
		expect(init1?.body).toBe('{"title":"hello"}');
		expect(new Headers(init1?.headers).get("content-type")).toBe(
			"application/json",
		);
		await safeFetch.put("https://api.example.com/items/1", {
			json: { title: "updated" },
			headers: { "Content-Type": "application/merge-patch+json" },
			fetch: mockFetch,
		});

		const [, init2] = mockFetch.mock.calls[1] ?? [];
		expect(init2?.method).toBe("PUT");
		expect(new Headers(init2?.headers).get("content-type")).toBe(
			"application/merge-patch+json",
		);

		await safeFetch.patch("https://api.example.com/items/1", {
			fetch: mockFetch,
		});
		expect(mockFetch.mock.calls[2]?.[1]?.method).toBe("PATCH");

		await safeFetch.delete("https://api.example.com/items/1", {
			fetch: mockFetch,
		});
		expect(mockFetch.mock.calls[3]?.[1]?.method).toBe("DELETE");
	});

	it("orThrow returns parsed data on success and throws SafeFetchError on failure", async () => {
		const mockFetch = vi
			.fn<typeof fetch>()
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ ok: 1 }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			)
			.mockResolvedValueOnce(
				new Response(JSON.stringify({ message: "Not Found" }), {
					status: 404,
					statusText: "Not Found",
					headers: { "content-type": "application/json" },
				}),
			);
		const data = await safeFetch.orThrow<{ ok: number }>(
			"https://api.example/com/ok",
			{ fetch: mockFetch },
		);

		expect(data).toEqual({ ok: 1 });

		await expect(
			safeFetch.orThrow("https://api.example.com/missing", {
				fetch: mockFetch,
			}),
		).rejects.toBeInstanceOf(HttpError);
	});
});
