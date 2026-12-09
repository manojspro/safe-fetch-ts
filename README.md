# safe-fetch-ts

Fetch Helper - Zero-dependency, tiny(<3kb) yet Powerful TypeScript `fetch` wrapper with typed discriminated-union results, automatic `response.ok` handling, timeouts, smart retries, and Standard Schema (Zod / Valibot / ArkType) validation.

[![npm version](https://img.shields.io/npm/v/safe-fetch-ts.svg)](https://www.npmjs.com/package/safe-fetch-ts)
[![bundle size](https://img.shields.io/bundlephobia/minzip/safe-fetch-ts)](https://bundlephobia.com/package/safe-fetch-ts)
[![CI](https://github.com/manojspro/safe-fetch-ts/actions/workflows/ci.yml/badge.svg)](https://github.com/manojspro/safe-fetch-ts/actions/workflows/ci.yml)
[![license](https://img.shields.io/npm/l/safe-fetch-ts.svg)](./LICENSE)
[![MPrifact Hub](https://img.shields.io/badge/Docs%20%26%20Hub-MPrifact-blue)](https://mprifact-hub.pages.dev/npm/safe-fetch-ts/)

- **Package Page & Docs:** [https://mprifact-hub.pages.dev/npm/safe-fetch-ts/](https://mprifact-hub.pages.dev/npm/safe-fetch-ts/)
- **All MPrifact Packages:** [https://mprifact-hub.pages.dev/](https://mprifact-hub.pages.dev/)

Works everywhere `fetch` exists: **Node.js 20+, Bun, Deno, Cloudflare Workers, Vercel Edge, React, Next.js, Vue, Angular, and browsers.**

---

## Install

```bash
npm install safe-fetch-ts
# or
pnpm add safe-fetch-ts
# or
yarn add safe-fetch-ts
```

## 5-Line Quick Start

```ts
import { safeFetch } from "safe-fetch-ts";

const res = await safeFetch<{ id: number; name: string }>(
	"[https://api.example.com/users/1](https://api.example.com/users/1)",
	{ timeoutMs: 5_000, retries: 2 },
);

if (!res.ok) {
	console.error(res.error.type, res.error.message);
} else {
	console.log(res.data.name); // fully typed
}
```

---

## Why `safe-fetch-ts`?

| Feature                                              | Native `fetch` | `axios` | `safe-fetch-ts` |
| :--------------------------------------------------- | :------------: | :-----: | :-------------: |
| Zero runtime dependencies                            |       ✅       |   ❌    |       ✅        |
| No `try/catch` boilerplate (`{ ok, data, error }`)   |       ❌       |   ❌    |       ✅        |
| Handles non-2xx (`!response.ok`) automatically       |       ❌       |   ✅    |       ✅        |
| Safe `204 No Content` & empty body parsing           |       ❌       |   ✅    |       ✅        |
| Typed discriminated-union errors                     |       ❌       |   ❌    |       ✅        |
| Per-attempt timeout + caller `AbortSignal`           |     Manual     |   ✅    |       ✅        |
| Exponential backoff + `Retry-After` header           |       ❌       | Plugin  |       ✅        |
| Standard Schema validation (Zod / Valibot / ArkType) |       ❌       |   ❌    |       ✅        |
| Dual ESM + CJS, Edge & Browser native                |       ✅       | Partial |       ✅        |

---

## Core Features

### 1. Typed Discriminated-Union Errors (No `try/catch`)

Every failure returns `{ ok: false, error, response }` where `error` is a real `Error` subclass with a `type` discriminant:

```ts
const res = await safeFetch<User>(
	"[https://api.example.com/me](https://api.example.com/me)",
);

if (!res.ok) {
	switch (res.error.type) {
		case "http":
			// res.error.status, res.error.statusText, res.error.body
			console.error(`HTTP ${res.error.status}:`, res.error.body);
			break;
		case "timeout":
			// res.error.timeoutMs
			console.error(`Timed out after ${res.error.timeoutMs}ms`);
			break;
		case "network":
			console.error("Offline or DNS error:", res.error.message);
			break;
		case "parse":
			// res.error.rawBody
			console.error("Malformed JSON:", res.error.rawBody);
			break;
		case "validation":
			// res.error.issues, res.error.data
			console.error("Schema mismatch:", res.error.issues);
			break;
		case "abort":
			console.log("Cancelled by caller");
			break;
	}
}
```

Prefer exceptions? Use `safeFetch.orThrow()`—it returns `Promise<T>` directly and throws the exact `SafeFetchError` instance (checkable with `isSafeFetchError(err)` or `err instanceof HttpError`).

```ts
import { HttpError, isSafeFetchError, safeFetch } from "safe-fetch-ts";

try {
	const user = await safeFetch.orThrow<User>(
		"[https://api.example.com/me](https://api.example.com/me)",
	);
	console.log(user);
} catch (err) {
	if (err instanceof HttpError) {
		console.error(err.status, err.body);
	} else if (isSafeFetchError(err)) {
		console.error(err.type, err.message);
	}
}
```

### 2. Zero-Dep Validation (Standard Schema v1)

Pass any **Zod (v3.24+ / v4)**, **Valibot (v1+)**, or **ArkType (v2+)** schema via `schema`. The return type is automatically inferred with zero validation libraries bundled.

```ts
import { z } from "zod";
import { safeFetch } from "safe-fetch-ts";

const UserSchema = z.object({
	id: z.number(),
	email: z.string().email(),
});

const res = await safeFetch(
	"[https://api.example.com/me](https://api.example.com/me)",
	{
		schema: UserSchema,
	},
);

if (res.ok) {
	// res.data is automatically typed as { id: number; email: string }
	console.log(res.data.email);
}
```

### 3. Reusable API Client (`createSafeFetch`)

```ts
import { createSafeFetch } from "safe-fetch-ts";

const api = createSafeFetch({
	baseURL: "[https://api.example.com/v1](https://api.example.com/v1)",
	timeoutMs: 8_000,
	retries: 2,
	headers: {
		Authorization: `Bearer ${process.env.API_TOKEN}`,
	},
});

// Query params (null/undefined values are skipped automatically)
const list = await api.get<User[]>("/users", {
	params: { page: 1, role: "admin", filter: undefined },
});

// JSON shorthand auto-serializes and sets Content-Type: application/json
const created = await api.post<User>("/users", {
	json: { name: "Manoj", role: "admin" },
});
```

### 4. Smart Retries & `Retry-After`

Retries are **opt-in** (`retries: 0` by default) and only fire for idempotent HTTP methods (`GET`, `HEAD`, `OPTIONS`, `PUT`, `DELETE`) on transient failures (`408`, `429`, `500`, `502`, `503`, `504`, `NetworkError`, `TimeoutError`).

```ts
const res = await safeFetch(
	"[https://api.example.com/data](https://api.example.com/data)",
	{
		retries: {
			retries: 3,
			delayMs: 300,
			maxDelayMs: 10_000,
			respectRetryAfter: true, // honors HTTP Retry-After seconds & HTTP-dates
			onRetry: ({ attempt, delayMs, error }) => {
				console.warn(`Retry #${attempt} in ${delayMs}ms (${error.type})`);
			},
		},
	},
);
```

### 5. Timeouts & Cancellation

Per-attempt `timeoutMs` composes cleanly with any caller-provided `AbortSignal`:

```ts
const controller = new AbortController();

const res = await safeFetch(
	"[https://api.example.com/reports](https://api.example.com/reports)",
	{
		timeoutMs: 5_000,
		signal: controller.signal,
	},
);

// If timeoutMs elapses -> res.error.type === "timeout"
// If controller.abort() is called -> res.error.type === "abort"
```

### 6. Response Parsing Modes

By default (`parseAs: "auto"`):

- `204`, `205`, `304`, `HEAD`, and empty bodies return `undefined` (never crashes on `.json()`).
- `application/json` and `+json` MIME types (e.g., `application/vnd.api+json`) are parsed as JSON.
- All other responses return `text`.

Override per request with `parseAs: "json" | "text" | "blob" | "arrayBuffer" | "raw"`.

---

## API Reference

| Export                                                                                     | Description                                               |
| :----------------------------------------------------------------------------------------- | :-------------------------------------------------------- |
| `safeFetch(input, options?)`                                                               | Default client returning `Promise<SafeFetchResult<T>>`.   |
| `safeFetch.orThrow(input, options?)`                                                       | Returns `Promise<T>` or throws a `SafeFetchError`.        |
| `safeFetch.get / post / put / patch / delete`                                              | HTTP method shorthands.                                   |
| `createSafeFetch(defaults?)`                                                               | Creates a pre-configured client instance.                 |
| `HttpError`, `NetworkError`, `TimeoutError`, `AbortError`, `ParseError`, `ValidationError` | Typed error classes extending `SafeFetchBaseError`.       |
| `isSafeFetchError(err)`                                                                    | Runtime type guard for narrowing `unknown` caught errors. |

---

## More Packages by MPrifact

Explore all our open-source developer tools and packages at **[MPrifact Hub](https://mprifact-hub.pages.dev/)**, or view the dedicated docs for this package at **[mprifact-hub.pages.dev/npm/safe-fetch-ts](https://mprifact-hub.pages.dev/npm/safe-fetch-ts/)**.

## License

[MIT](./LICENSE) © 2026 Manoj
