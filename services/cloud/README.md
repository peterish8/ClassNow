# ClassNow cloud worker

An optional Cloudflare Worker that reads a timetable photo when the on-device scanner cannot. The app calls it only if the user turned on **Settings → Cloud reading** (off by default).

`POST /extract` with header `x-classnow-token: <APP_TOKEN>` and body:

```json
{ "imageBase64": "<JPEG base64>", "mimeType": "image/jpeg", "fallbackMonday": "2026-12-07" }
```

It tries providers in order and moves on after a network error, timeout (25 s), HTTP 429 or 5xx, any other provider error, or a reply that is not valid timetable JSON:

1. Google Gemini (`generateContent`, JSON mode with a response schema): `gemini-3.8-flash`, then `gemini-3.5-flash-lite`
2. OpenRouter (free vision models): `google/gemma-4-31b-it:free`, `google/gemma-4-26b-a4b-it:free`, `nvidia/nemotron-3.5-super-vl:free`
3. Groq: `qwen/qwen3.8-27b`

Model ids were checked on 2026-12-09 against https://ai.google.dev/gemini-api/docs/pricing, https://openrouter.ai/api/v1/models and https://console.groq.com/docs/vision. Free tiers and model names change; edit the `*_MODELS` variables in `wrangler.toml` (comma-separated, tried in order) without touching code.

Success: `200 { "provider", "model", "result": { weekTitle, weekStart, events[] } }`. Failure: `502 { "error": "all_providers_failed", "failures": [{ provider, model, reason }] }`, or `503 no_provider_configured` when no key is set. Other errors: 401 bad token, 413 body over 4 MB, 429 rate limited, 400 bad request.

## Setup

You need a free Cloudflare account and at least one provider key.

```sh
cd cloud-worker
npm install
npx wrangler login

# Provider keys (set the ones you have; missing providers are skipped)
npx wrangler secret put GEMINI_API_KEY       # https://aistudio.google.com/api-keys
npx wrangler secret put OPENROUTER_API_KEY   # https://openrouter.ai/keys
npx wrangler secret put GROQ_API_KEY         # https://console.groq.com/keys

# Shared secret the app sends in x-classnow-token. Any long random string.
npx wrangler secret put APP_TOKEN

npm run typecheck
npm run deploy
```

Wrangler prints the worker URL. In the app project set it in `app.json`:

```json
"extra": { "cloudExtractUrl": "https://classnow-cloud.<your-subdomain>.workers.dev/extract", "cloudAppToken": "<the same APP_TOKEN>" }
```

(or `EXPO_PUBLIC_CLOUD_EXTRACT_URL` and `EXPO_PUBLIC_CLOUD_APP_TOKEN` at build time), then rebuild the app. Keys never go in the app or in this repository. `npx wrangler dev` reads local secrets from a `.dev.vars` file, which is git-ignored.

## Rate limiting

Each IP gets `RATE_LIMIT_PER_HOUR` requests (default 20). With the optional `RATE_LIMIT` KV namespace bound (see `wrangler.toml`) the counter is shared across the whole worker. Without it the worker falls back to a per-isolate in-memory counter, which resets on cold starts and is not shared between data centres, so treat it as best effort. The KV counter is read-then-write, so a burst can slightly overshoot the limit.

## Privacy and limits

- The photo is forwarded to whichever provider answers. Free tiers of some providers may use submitted content to improve their products. The worker stores nothing and does not log images.
- `APP_TOKEN` ends up inside the APK, so it only deters casual abuse. Keep the rate limit on, and rotate the token (`wrangler secret put APP_TOKEN`, then ship a new build) if it leaks.
- The worker normalises replies (24-hour times, weekday names, dropped empty or backwards events), and the app re-checks dates and times and still shows everything for review before saving.
