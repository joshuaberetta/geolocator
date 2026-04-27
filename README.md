# Geolocator

A stateless Cloudflare Worker that converts a free-text location description into structured coordinates. Designed for humanitarian field use where descriptions are vague, multilingual, or rely on local landmarks rather than formal addresses.

## How it works

```
Description (text or voice)
  └─► LLM extraction   — GPT-4o parses the description into structured search params
        └─► Google Places  — text search → nearby search → geocode fallback (in priority order)
              └─► LLM re-ranker   — GPT-4o picks the best candidate when multiple results are returned
                    └─► Structured coordinates + confidence + candidates
```

**Voice input** — the browser UI includes a Record button that captures audio via `MediaRecorder`, transcribes it via OpenAI Whisper (`POST /transcribe`), and populates the description field for review before geocoding.

**Multilingual** — descriptions can be in English, French, Arabic, Swahili, Portuguese, or any other language GPT-4o and Whisper support. Place names are preserved as-is.

---

## Prerequisites

- [Cloudflare account](https://dash.cloudflare.com/sign-up) with Workers enabled
- [OpenAI API key](https://platform.openai.com/api-keys) — used for GPT-4o (extraction + re-ranking) and Whisper (transcription)
- [Google Cloud project](https://console.cloud.google.com/) with **Places API (New)** and **Geocoding API** enabled

---

## Setup

```bash
npm install
wrangler login
wrangler secret put OPENAI_API_KEY
wrangler secret put GOOGLE_PLACES_API_KEY
wrangler deploy
```

Both secrets are accessed in the Worker via `env.OPENAI_API_KEY` and `env.GOOGLE_PLACES_API_KEY`. No other configuration is needed.

---

## Development

```bash
npm run dev       # local dev server via wrangler (hot-reload)
npm test          # run test suite once (vitest)
npm run test:watch  # watch mode
```

---

## Endpoints

### `GET /`

Serves the browser UI. No parameters.

### `POST /transcribe`

Transcribes an audio recording via OpenAI Whisper. Used by the browser UI's Record button.

```http
POST /transcribe
Content-Type: multipart/form-data

audio: <audio blob>   (max 25 MB, any codec supported by Whisper)
```

**Response**

```json
{ "transcription": "health clinic behind the main market near the water tower" }
```

### `POST /geolocate`

```http
POST /geolocate
Content-Type: application/json

{
  "description": "health clinic behind the main market, near the water tower, about 3km from Butembo town centre"
}
```

`description` must be between 10 and 1000 characters.

### `GET /geolocate?description=...`

Equivalent to `POST /geolocate`. Useful for quick testing from the browser address bar or `curl`.

---

## Response shape

```json
{
  "location": {
    "lat": -0.1302,
    "lng": 29.2921,
    "formatted_address": "Avenue Kimemi, Butembo, Democratic Republic of the Congo",
    "place_id": "ChIJ..."
  },
  "confidence": "medium",
  "source": "places_text",
  "candidates": [
    {
      "name": "Centre de Santé Kimemi",
      "formatted_address": "Avenue Kimemi, Butembo, ...",
      "lat": -0.1302,
      "lng": 29.2921,
      "place_types": ["health"],
      "place_id": "ChIJ..."
    }
  ],
  "extraction": {
    "primary_query": "health clinic Butembo North Kivu DRC",
    "anchor_place": "Butembo",
    "place_type": "health clinic",
    "spatial_offset": { "direction": "behind", "reference": "main market", "distance_m": 3000 },
    "admin_context": { "country": "Democratic Republic of Congo", "region": "North Kivu" },
    "confidence": "medium",
    "language_detected": "en",
    "ambiguity_notes": null
  },
  "reranked": true,
  "warnings": [],
  "processing_ms": {
    "extraction": 420,
    "places_primary": 310,
    "reranking": 185,
    "total": 915
  }
}
```

### Fields

| Field | Description |
|---|---|
| `location` | Best matching coordinates and address, or `null` if nothing was found |
| `confidence` | `high` / `medium` / `low` / `failed` — derived from extraction confidence and search source |
| `source` | `places_text`, `places_nearby`, `fallback_geocode`, or `failed` |
| `candidates` | Up to 3 candidates returned by Google, ordered by re-ranker when `reranked: true` |
| `extraction` | Structured output from the LLM extraction stage |
| `reranked` | `true` if the re-ranker reordered candidates |
| `warnings` | Human-readable notes about fallbacks or degraded results |
| `processing_ms` | Per-stage and total timing |

### Confidence levels

| Value | Meaning |
|---|---|
| `high` | A specific named place was clearly identified |
| `medium` | Place type + location context present but some ambiguity |
| `low` | Only vague contextual clues; or result came from fallback geocode |
| `failed` | No usable location data could be extracted or found |

### Search sources

The worker tries three strategies in order, moving to the next only if the previous returns no results:

1. **`places_text`** — Google Places Text Search on the extracted `primary_query`
2. **`places_nearby`** — Nearby Search centred on the geocoded `anchor_place` with the extracted radius
3. **`fallback_geocode`** — Geocoding API on the `anchor_place` alone (coordinates only, no place match)

---

## Project structure

```
src/
  index.js        — request routing, entry point
  validator.js    — input validation (length, type)
  extractor.js    — LLM extraction stage (GPT-4o)
  transcriber.js  — audio transcription (Whisper)
  places.js       — Google Places API (text → nearby → geocode)
  reranker.js     — LLM re-ranking stage (GPT-4o)
  assembler.js    — response builder
  constants.js    — LLM system prompts
  ui.js           — browser UI (single HTML string)
test/
  *.test.js       — vitest unit tests for each module
```

---

## Notes

- **Auth** — no application-level authentication. Abuse protection is handled via Cloudflare WAF rate limiting rules (recommended: 60 req / 60 s per IP on the Worker route).
- **Models** — GPT-4o with `temperature: 0` for deterministic structured JSON output; Whisper `whisper-1` for transcription.
- **Google APIs** — enable both **Places API (New)** and **Geocoding API** in your Google Cloud project. The legacy Places API is not used.
