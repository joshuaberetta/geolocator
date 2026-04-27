import { validate } from './validator.js';
import { extract } from './extractor.js';
import { searchPlaces } from './places.js';
import { rerank } from './reranker.js';
import { assemble } from './assembler.js';
import { renderUI } from './ui.js';
import { transcribe } from './transcriber.js';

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

    // Transcribe audio to text
    if (url.pathname === '/transcribe') {
      if (request.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405);
      }

      let formData;
      try {
        formData = await request.formData();
      } catch {
        return jsonResponse({ error: 'Expected multipart/form-data' }, 400);
      }

      const audioFile = formData.get('audio');
      if (!audioFile || typeof audioFile === 'string') {
        return jsonResponse({ error: 'Missing audio field' }, 400);
      }

      if (audioFile.size > 25 * 1024 * 1024) {
        return jsonResponse({ error: 'Audio file exceeds 25 MB limit' }, 413);
      }

      let transcription;
      try {
        transcription = await transcribe(audioFile, env.OPENAI_API_KEY);
      } catch (e) {
        return jsonResponse({ error: 'Transcription failed', detail: e.message }, 502);
      }

      return jsonResponse({ transcription }, 200);
    }

    if (url.pathname !== '/geolocate') {
      return jsonResponse({ error: 'Not found' }, 404);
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
      return jsonResponse(
        assemble(null, [], extraction, timings, ['Description too vague to extract location data']),
        200,
      );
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
      assemble(
        finalCandidates[0] ?? null,
        finalCandidates,
        extraction,
        timings,
        placesResult.warnings,
        reranked,
        placesResult.source,
      ),
    );
  },
};

function jsonResponse(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}
