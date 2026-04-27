# geolocate-worker — Build Plan

A stateless Cloudflare Worker that accepts a free-text location description and returns structured coordinates using an LLM extraction layer + Google Places API + optional LLM re-ranking.

---

## Repository structure

```
geolocate-worker/
├── src/
│   ├── index.js          ← request routing, entry point
│   ├── validator.js      ← input validation
│   ├── extractor.js      ← LLM extraction layer (OpenAI)
│   ├── places.js         ← Google Places API calls
│   ├── reranker.js       ← LLM re-ranking layer (OpenAI)
│   ├── assembler.js      ← response builder
│   ├── constants.js      ← prompts, defaults, error messages
│   └── ui.js             ← HTML string for the browser UI
├── wrangler.toml
├── package.json
└── README.md
```

---

## wrangler.toml

```toml
name = "geolocate-worker"
main = "src/index.js"
compatibility_date = "2024-11-01"

[vars]
ENVIRONMENT = "production"

# Secrets — set via:
# wrangler secret put OPENAI_API_KEY
# wrangler secret put GOOGLE_PLACES_API_KEY

[[rate_limiting]]
namespace_id = "geolocate_rl"
simple = { limit = 60, period = 60 }
```

---

## Quick deploy

```bash
npm install -g wrangler
wrangler login
wrangler secret put OPENAI_API_KEY
wrangler secret put GOOGLE_PLACES_API_KEY
wrangler deploy
```

---

## Endpoint

### `GET /`

Serves the browser UI (see **src/ui.js** below). No parameters.

### `POST /geolocate`

```http
POST /geolocate
Content-Type: application/json

{
  "description": "health clinic behind the main market, near the water tower, about 3km from Butembo town centre"
}
```

### `GET /geolocate?description=...`

Both methods return the same response shape. Use GET for quick testing; POST for production and long/multilingual descriptions.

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
      "formatted_address": "...",
      "lat": -0.1302,
      "lng": 29.2921,
      "place_types": ["health", "establishment"],
      "place_id": "ChIJ..."
    }
  ],
  "extraction": {
    "primary_query": "health clinic Butembo DRC",
    "anchor_place": "Butembo",
    "place_type": "health clinic",
    "spatial_offset": {
      "direction": "behind",
      "reference": "main market",
      "distance_m": 3000
    },
    "admin_context": {
      "country": "Democratic Republic of Congo",
      "region": "North Kivu"
    },
    "confidence": "medium",
    "language_detected": "en",
    "ambiguity_notes": "Multiple markets in Butembo centre — nearest to water tower used as tiebreak"
  },
  "reranked": false,
  "warnings": ["spatial offset applied — nearby search used as secondary pass"],
  "processing_ms": {
    "extraction": 420,
    "places_primary": 310,
    "places_secondary": 280,
    "reranking": 0,
    "total": 1010
  }
}
```

### Confidence levels

| Value | Meaning |
|---|---|
| `high` | Single strong Places match, LLM confident extraction |
| `medium` | Match found but ambiguity present or spatial offset applied |
| `low` | Weak match, fallback geocoding used |
| `failed` | No usable location could be determined |

### Source values

| Value | Meaning |
|---|---|
| `places_text` | Primary Text Search hit |
| `places_nearby` | Secondary Nearby Search after anchor geocode |
| `fallback_geocode` | Geocoding API used on anchor only |
| `failed` | No result |

---

## src/ui.js

Returns a self-contained HTML string. No external dependencies — plain HTML, inline CSS, and vanilla JS only. Served by the worker at `GET /`.

Layout:
- Full-viewport centered card, max-width 640 px
- `<textarea>` — 6 rows, full-width, placeholder text with an example description
- **Geolocate** `<button>` — disabled while a request is in flight; label changes to "Processing…"
- Result area below the button, hidden until a response arrives:
  - **Location block** — `formatted_address`, `lat`/`lng` as a copyable pair, confidence badge (colour-coded: green = high, amber = medium, red = low/failed), source tag
  - **Warnings** — shown as a small bulleted list if `warnings.length > 0`
  - **Candidates** — collapsed `<details>` showing all candidates returned by Places as a simple table (name, address, lat/lng)
  - **Extraction** — collapsed `<details>` showing the raw extraction JSON in a `<pre>` block
  - **Timing** — `processing_ms.total` shown as a small footer note
- Error state — if the API returns a non-200 or an `error` field, show the error message in a red banner above the result area

The submit handler:
1. Reads the textarea value
2. POSTs `{ description }` to `/geolocate` with `Content-Type: application/json`
3. Awaits the JSON response
4. Renders the result area (or error banner)
5. Re-enables the button

Keyboard: `Ctrl+Enter` / `Cmd+Enter` in the textarea submits the form.

```js
export function renderUI() {
  return `<!DOCTYPE html>\n<html lang="en">\n<!-- full HTML returned as a template literal -->`;
}
```

*(The actual template literal will be filled in during implementation — the structure above is the authoritative spec.)*

---

## src/index.js

Entry point. Handles routing, CORS, rate limiting pass-through, and orchestrates the pipeline.

```js
import { validate } from './validator.js';
import { extract } from './extractor.js';
import { searchPlaces } from './places.js';
import { rerank } from './reranker.js';
import { assemble } from './assembler.js';
import { renderUI } from './ui.js';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    // Serve browser UI
    if (url.pathname === '/') {
      return new Response(renderUI(), {
        headers: { 'Content-Type': 'text/html;charset=UTF-8' },
      });
    }

    if (url.pathname !== '/geolocate') {
      return new Response(JSON.stringify({ error: 'Not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
      });
    }

    // Parse description from GET or POST
    let description;
    try {
      if (request.method === 'GET') {
        description = url.searchParams.get('description');
      } else if (request.method === 'POST') {
        const body = await request.json();
        description = body.description;
      } else {
        return jsonResponse({ error: 'Method not allowed' }, 405);
      }
    } catch {
      return jsonResponse({ error: 'Invalid request body' }, 400);
    }

    // Validate
    const validationError = validate(description);
    if (validationError) {
      return jsonResponse({ error: validationError }, 400);
    }

    const timings = {};

    // Stage 1: LLM extraction
    let extraction;
    const t1 = Date.now();
    try {
      extraction = await extract(description, env.OPENAI_API_KEY);
    } catch (e) {
      return jsonResponse({ error: 'Extraction stage failed', detail: e.message }, 502);
    }
    timings.extraction = Date.now() - t1;

    if (extraction.confidence === 'failed') {
      return jsonResponse(assemble(null, [], extraction, timings, ['Description too vague to extract location data']), 200);
    }

    // Stage 2: Google Places
    const t2 = Date.now();
    let placesResult;
    try {
      placesResult = await searchPlaces(extraction, env.GOOGLE_PLACES_API_KEY);
    } catch (e) {
      return jsonResponse({ error: 'Places API failed', detail: e.message }, 502);
    }
    timings.places_primary = Date.now() - t2;

    // Stage 3: Re-rank if multiple candidates
    let reranked = false;
    let finalCandidates = placesResult.candidates;
    if (placesResult.candidates.length > 1) {
      const t3 = Date.now();
      try {
        const rerankedResult = await rerank(description, placesResult.candidates, env.OPENAI_API_KEY);
        finalCandidates = rerankedResult.candidates;
        reranked = true;
        timings.reranking = Date.now() - t3;
      } catch {
        // Non-fatal — use Places ordering
        timings.reranking = 0;
      }
    } else {
      timings.reranking = 0;
    }

    timings.total = Object.values(timings).reduce((a, b) => a + b, 0);

    return jsonResponse(
      assemble(finalCandidates[0] ?? null, finalCandidates, extraction, timings, placesResult.warnings, reranked, placesResult.source)
    );
  },
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}
```

---

## src/validator.js

```js
export function validate(description) {
  if (!description || typeof description !== 'string') {
    return 'description is required';
  }
  const trimmed = description.trim();
  if (trimmed.length < 10) {
    return 'description is too short — minimum 10 characters';
  }
  if (trimmed.length > 1000) {
    return 'description is too long — maximum 1000 characters';
  }
  return null; // valid
}
```

---

## src/extractor.js

Calls OpenAI with a strict structured extraction prompt. Returns a JSON object the Places layer can act on directly.

```js
import { EXTRACTOR_SYSTEM_PROMPT } from './constants.js';

export async function extract(description, apiKey) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: EXTRACTOR_SYSTEM_PROMPT },
        { role: 'user', content: description },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI API error: ${response.status}`);
  }

  const data = await response.json();
  const raw = data.choices[0].message.content;

  try {
    return JSON.parse(raw);
  } catch {
    throw new Error('Extractor returned invalid JSON');
  }
}
```

---

## src/places.js

Runs the Places API call sequence. Tries Text Search first, falls back to Nearby Search if a spatial offset exists or confidence is low, then falls back to the Geocoding API on anchor only.

```js
const PLACES_TEXT_SEARCH_URL = 'https://places.googleapis.com/v1/places:searchText';
const PLACES_NEARBY_URL = 'https://places.googleapis.com/v1/places:searchNearby';
const GEOCODING_URL = 'https://maps.googleapis.com/maps/api/geocode/json';

const FIELDS = 'places.id,places.displayName,places.formattedAddress,places.location,places.types';

export async function searchPlaces(extraction, apiKey) {
  const warnings = [];

  // --- Primary: Text Search ---
  const primaryQuery = [
    extraction.primary_query,
    extraction.admin_context?.country,
  ].filter(Boolean).join(', ');

  const textResults = await textSearch(primaryQuery, apiKey);

  if (textResults.length > 0) {
    return {
      candidates: textResults.slice(0, 3).map(normalisePlaceResult),
      source: 'places_text',
      warnings,
    };
  }

  // --- Secondary: Nearby Search (if spatial offset or anchor available) ---
  if (extraction.anchor_place) {
    warnings.push('Text search returned no results — trying nearby search on anchor place');

    const anchorCoords = await geocodeAnchor(extraction.anchor_place, extraction.admin_context?.country, apiKey);

    if (anchorCoords) {
      const radius = extraction.spatial_offset?.distance_m ?? 500;
      const nearbyResults = await nearbySearch(anchorCoords, radius, extraction.place_type, apiKey);

      if (nearbyResults.length > 0) {
        warnings.push(`Spatial offset applied — searched within ${radius}m of "${extraction.anchor_place}"`);
        return {
          candidates: nearbyResults.slice(0, 3).map(normalisePlaceResult),
          source: 'places_nearby',
          warnings,
        };
      }
    }

    // --- Fallback: Geocoding API on anchor only ---
    warnings.push('Nearby search returned no results — falling back to anchor geocode only');
    const fallbackCoords = await geocodeAnchor(extraction.anchor_place, extraction.admin_context?.country, apiKey);
    if (fallbackCoords) {
      return {
        candidates: [{
          name: extraction.anchor_place,
          formatted_address: `${extraction.anchor_place}, ${extraction.admin_context?.country ?? ''}`.trim(),
          lat: fallbackCoords.lat,
          lng: fallbackCoords.lng,
          place_types: ['fallback'],
          place_id: null,
        }],
        source: 'fallback_geocode',
        warnings,
      };
    }
  }

  return { candidates: [], source: 'failed', warnings };
}

async function textSearch(query, apiKey) {
  const res = await fetch(PLACES_TEXT_SEARCH_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELDS,
    },
    body: JSON.stringify({ textQuery: query }),
  });
  const data = await res.json();
  return data.places ?? [];
}

async function nearbySearch(coords, radiusMeters, placeType, apiKey) {
  const body = {
    locationRestriction: {
      circle: {
        center: { latitude: coords.lat, longitude: coords.lng },
        radius: radiusMeters,
      },
    },
    maxResultCount: 5,
  };
  if (placeType) {
    // Map free-text place type to a Places API type where possible
    body.includedTypes = [mapPlaceType(placeType)];
  }
  const res = await fetch(PLACES_NEARBY_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': FIELDS,
    },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  return data.places ?? [];
}

async function geocodeAnchor(anchorPlace, country, apiKey) {
  const query = [anchorPlace, country].filter(Boolean).join(', ');
  const url = `${GEOCODING_URL}?address=${encodeURIComponent(query)}&key=${apiKey}`;
  const res = await fetch(url);
  const data = await res.json();
  if (data.results?.[0]) {
    return data.results[0].geometry.location;
  }
  return null;
}

function normalisePlaceResult(place) {
  return {
    name: place.displayName?.text ?? null,
    formatted_address: place.formattedAddress ?? null,
    lat: place.location?.latitude ?? null,
    lng: place.location?.longitude ?? null,
    place_types: place.types ?? [],
    place_id: place.id ?? null,
  };
}

// Maps free-text extracted place types to Google Places API includedTypes values
// Full list: https://developers.google.com/maps/documentation/places/web-service/place-types
function mapPlaceType(extracted) {
  const map = {
    'health clinic': 'health',
    'clinic': 'health',
    'hospital': 'hospital',
    'school': 'school',
    'market': 'supermarket',
    'mosque': 'mosque',
    'church': 'church',
    'camp': 'campground',
    'water point': 'point_of_interest',
    'bridge': 'point_of_interest',
    'checkpoint': 'point_of_interest',
  };
  const lower = extracted.toLowerCase();
  return map[lower] ?? 'point_of_interest';
}
```

---

## src/reranker.js

Only called when Places returns 2+ candidates. Sends the original description and candidate list to OpenAI and asks it to pick the best match.

```js
import { RERANKER_SYSTEM_PROMPT } from './constants.js';

export async function rerank(description, candidates, apiKey) {
  const userMessage = JSON.stringify({
    description,
    candidates: candidates.map((c, i) => ({
      index: i,
      name: c.name,
      formatted_address: c.formatted_address,
      place_types: c.place_types,
      lat: c.lat,
      lng: c.lng,
    })),
  });

  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: 'gpt-4o',
      temperature: 0,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: RERANKER_SYSTEM_PROMPT },
        { role: 'user', content: userMessage },
      ],
    }),
  });

  if (!response.ok) {
    throw new Error(`OpenAI reranker error: ${response.status}`);
  }

  const data = await response.json();
  const result = JSON.parse(data.choices[0].message.content);

  // Reorder candidates so best match is first
  const best = candidates[result.best_index];
  const rest = candidates.filter((_, i) => i !== result.best_index);

  return {
    candidates: [best, ...rest],
    reasoning: result.reasoning,
    confidence_adjustment: result.confidence_adjustment,
  };
}
```

---

## src/assembler.js

Builds the final response object from all pipeline outputs.

```js
export function assemble(topResult, candidates, extraction, timings, warnings = [], reranked = false, source = 'failed') {
  const location = topResult
    ? {
        lat: topResult.lat,
        lng: topResult.lng,
        formatted_address: topResult.formatted_address,
        place_id: topResult.place_id ?? null,
      }
    : null;

  // Derive final confidence
  let confidence = extraction.confidence ?? 'low';
  if (source === 'fallback_geocode') confidence = 'low';
  if (source === 'failed' || !topResult) confidence = 'failed';

  return {
    location,
    confidence,
    source,
    candidates,
    extraction,
    reranked,
    warnings,
    processing_ms: {
      ...timings,
      total: timings.total ?? Object.values(timings).reduce((a, b) => a + b, 0),
    },
  };
}
```

---

## src/constants.js — System prompts

### Extractor system prompt

```js
export const EXTRACTOR_SYSTEM_PROMPT = `
You are a humanitarian field location extraction assistant. Your job is to parse
a free-text location description provided by a field worker or enumerator and
extract structured data that can be used to query the Google Places API.

Descriptions may be vague, multilingual, misspelled, or use local terminology.
Do your best to extract the most useful elements. Never invent place names or
coordinates. If the description is too vague to extract anything useful, return
confidence "failed" with a reason.

Return ONLY a valid JSON object with no preamble, no markdown, no explanation.

Schema:
{
  "primary_query": "string — the single best query string to send to Google Places Text Search. Should include the place name or type plus the most specific location context available (e.g. 'health clinic Butembo North Kivu DRC'). Never include vague spatial terms like 'behind' or 'near' in this field.",
  "anchor_place": "string or null — the most geocodable named location in the description (town, city, landmark, known facility). Used as the centre point for nearby search if text search fails.",
  "place_type": "string or null — the type of place being described in plain English (e.g. 'health clinic', 'school', 'market', 'mosque', 'water point', 'bridge'). Null if no facility type is mentioned.",
  "spatial_offset": {
    "direction": "string or null — cardinal or relative direction from anchor (e.g. 'north', 'behind', 'east of')",
    "reference": "string or null — the landmark the direction is relative to (e.g. 'main market', 'water tower')",
    "distance_m": "number or null — estimated distance in metres. Convert descriptions like '3km' to 3000. If vague (e.g. 'nearby', 'just behind'), use 300. Null if no distance mentioned."
  },
  "admin_context": {
    "country": "string or null — full country name in English if determinable",
    "region": "string or null — province, state, or region name if determinable"
  },
  "confidence": "string — one of: high, medium, low, failed. Use 'high' if a specific named place is clearly identifiable. 'medium' if a place type + location context are present but some ambiguity exists. 'low' if only vague contextual clues are available. 'failed' if no useful location data can be extracted.",
  "language_detected": "string — ISO 639-1 language code of the description (e.g. 'en', 'fr', 'ar', 'sw')",
  "ambiguity_notes": "string or null — brief note on any ambiguity or uncertainty in the extraction. Null if none."
}

Rules:
- Preserve place names exactly as given — do not translate them.
- Do not include directional or relative terms ('behind', 'near', 'next to') in primary_query.
- If the description is in French, Arabic, Swahili, Portuguese, or another language, extract accordingly — do not require English input.
- If a description mentions a well-known international landmark or organisation (e.g. 'UNHCR compound', 'WHO office'), include the organisation name in primary_query.
- Return confidence "failed" with ambiguity_notes explaining why if the description contains no geocodable information (e.g. 'somewhere in the field', 'I don't know').
`;
```

---

### Re-ranker system prompt

```js
export const RERANKER_SYSTEM_PROMPT = `
You are a humanitarian field location verification assistant. You will receive a
field worker's original location description and a list of candidate places
returned by the Google Places API.

Your job is to identify which candidate best matches the description, considering:
- Semantic match between the description and candidate name/address
- Place type alignment (e.g. a description mentioning a clinic should prefer health facilities)
- Geographic plausibility given any directional or distance cues in the description
- Local naming conventions and alternative spellings

Return ONLY a valid JSON object with no preamble, no markdown, no explanation.

Schema:
{
  "best_index": "number — zero-based index of the best matching candidate from the input list",
  "reasoning": "string — one sentence explaining why this candidate was selected over the others",
  "confidence_adjustment": "string — one of: upgrade, unchanged, downgrade. Use 'upgrade' if the best candidate is a very strong match that warrants increasing overall confidence. Use 'downgrade' if all candidates are weak matches. Use 'unchanged' otherwise."
}

Rules:
- Never select a candidate purely on ranking order — evaluate each one against the description.
- If all candidates are equally poor matches, still return the best_index but set confidence_adjustment to 'downgrade'.
- Do not introduce information not present in the description or candidate list.
- In humanitarian contexts, prefer health facilities, water points, schools, and official compound locations over commercial establishments when the description is ambiguous.
`;
```

---

## Error responses

All errors follow the same shape:

```json
{
  "error": "human-readable error message",
  "detail": "optional — technical detail for debugging"
}
```

| Condition | Status |
|---|---|
| Missing or invalid description | 400 |
| Description too short (< 10 chars) | 400 |
| Description too long (> 1000 chars) | 400 |
| OpenAI API failure | 502 |
| Google Places API failure | 502 |
| Route not found | 404 |
| Timeout (> 10s) | 504 |
| Extraction returns `confidence: "failed"` | 200 (degraded result) |
| Places returns 0 results after all fallbacks | 200 (degraded result) |

Extraction and re-ranking failures return 200 with a degraded result rather than an error — the pipeline always completes with the best available output.

---

## Build sequence

1. **Scaffold** — init wrangler project, wire up routing and CORS in `index.js`
2. **Validator** — implement `validator.js`, test edge cases (empty, too short, too long, non-string)
3. **Extractor** — implement `extractor.js` and `constants.js` (extractor prompt). Test in isolation against 10–15 real field description samples across languages and vagueness levels before wiring to the pipeline
4. **Places** — implement all three paths in `places.js`: Text Search primary, Nearby Search secondary, Geocoding API fallback
5. **Re-ranker** — implement `reranker.js` and add re-ranker prompt to `constants.js`, wire into pipeline
6. **Assembler** — implement confidence downgrade logic, warning generation, timing
7. **UI** — implement `src/ui.js`, add `GET /` route to `index.js`
8. **Rate limiting** — configure Cloudflare Rate Limiting rule in `wrangler.toml`
9. **Deploy** — full pipeline

---

## Testing samples (for extractor validation)

Use these during step 3 to stress-test the extraction prompt before wiring to Places:

| Description | Expected anchor | Expected confidence |
|---|---|---|
| `"health clinic behind the main market, near the water tower, about 3km from Butembo"` | Butembo | medium |
| `"we are at the UNHCR compound in Kakuma"` | Kakuma | high |
| `"clinique près du marché central de Goma, côté nord"` | Goma | medium |
| `"somewhere in the field near a river"` | null | failed |
| `"school next to the mosque on the main road, Dolo Ado"` | Dolo Ado | medium |
| `"مخيم الزعتري، الأردن"` (Za'atari camp, Jordan) | Za'atari | high |
| `"about 2km west of the Akagera park entrance"` | Akagera | medium |
| `"the red building"` | null | failed |

---

## Notes

- **No auth by design** — keep it stateless. Abuse protection is handled at the Cloudflare layer via rate limiting, not application-level tokens.
- **LLM model** — both layers use `gpt-4o` with `temperature: 0` and `response_format: json_object` for deterministic structured output. Do not use a lower model for the extractor — quality degrades significantly on vague multilingual descriptions.
- **Google Places (New) API** — this plan uses the Places API (New) endpoints (`places.googleapis.com/v1/...`), not the legacy Places API. Ensure the "Places API (New)" is enabled in your Google Cloud project, not just "Places API".
- **Cost per request** — approximately $0.01–0.02 at moderate volume (1 extractor call + 1–2 Places calls + optional reranker). At humanitarian field deployment volumes this is negligible.
- **Offline/batch use** — the API is stateless and can be called in batch from a post-processing script if field connectivity is limited. Queue descriptions and hit the endpoint when connectivity is restored.
