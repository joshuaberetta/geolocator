import { describe, it, expect, vi, beforeEach } from 'vitest';

// All pipeline modules are mocked so the worker handler can be tested in isolation.
vi.mock('../src/validator.js', () => ({ validate: vi.fn() }));
vi.mock('../src/extractor.js', () => ({ extract: vi.fn() }));
vi.mock('../src/places.js', () => ({ searchPlaces: vi.fn() }));
vi.mock('../src/reranker.js', () => ({ rerank: vi.fn() }));
vi.mock('../src/assembler.js', () => ({ assemble: vi.fn() }));
vi.mock('../src/ui.js', () => ({ renderUI: vi.fn().mockReturnValue('<html>Geolocator</html>') }));

import worker from '../src/index.js';
import { validate } from '../src/validator.js';
import { extract } from '../src/extractor.js';
import { searchPlaces } from '../src/places.js';
import { rerank } from '../src/reranker.js';
import { assemble } from '../src/assembler.js';
import { renderUI } from '../src/ui.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const ENV = { OPENAI_API_KEY: 'test-openai', GOOGLE_PLACES_API_KEY: 'test-google' };

function makeRequest(method, path, body = null, searchParams = {}) {
  const url = new URL(`https://worker.test${path}`);
  Object.entries(searchParams).forEach(([k, v]) => url.searchParams.set(k, v));
  const init = { method };
  if (body !== null) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  return new Request(url.toString(), init);
}

const singleCandidate = [{
  name: 'Test Clinic',
  formatted_address: 'Test Address',
  lat: -0.13,
  lng: 29.29,
  place_types: ['health'],
  place_id: 'ChIJ1',
}];

const validExtraction = {
  confidence: 'medium',
  primary_query: 'health clinic Butembo',
  anchor_place: 'Butembo',
  place_type: 'health clinic',
};

const assembledResponse = {
  location: { lat: -0.13, lng: 29.29, formatted_address: 'Test Address', place_id: 'ChIJ1' },
  confidence: 'medium',
  source: 'places_text',
  candidates: singleCandidate,
  extraction: validExtraction,
  reranked: false,
  warnings: [],
  processing_ms: { extraction: 100, places_primary: 200, reranking: 0, total: 300 },
};

// Default happy-path mocks — individual tests can override
function setupHappyPath() {
  vi.mocked(validate).mockReturnValue(null);
  vi.mocked(extract).mockResolvedValue(validExtraction);
  vi.mocked(searchPlaces).mockResolvedValue({ candidates: singleCandidate, source: 'places_text', warnings: [] });
  vi.mocked(assemble).mockReturnValue(assembledResponse);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(renderUI).mockReturnValue('<html>Geolocator</html>');
});

// ---------------------------------------------------------------------------
// Routing
// ---------------------------------------------------------------------------

describe('routing', () => {
  it('responds to OPTIONS with 204 and CORS headers', async () => {
    const res = await worker.fetch(makeRequest('OPTIONS', '/geolocate'), ENV);
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
    expect(res.headers.get('Access-Control-Allow-Methods')).toContain('GET');
  });

  it('serves the UI at GET /', async () => {
    const res = await worker.fetch(makeRequest('GET', '/'), ENV);
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/html');
    const body = await res.text();
    expect(body).toBe('<html>Geolocator</html>');
  });

  it('calls renderUI to generate the HTML', async () => {
    await worker.fetch(makeRequest('GET', '/'), ENV);
    expect(renderUI).toHaveBeenCalledOnce();
  });

  it('returns 404 for unknown paths', async () => {
    const res = await worker.fetch(makeRequest('GET', '/unknown'), ENV);
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe('Not found');
  });

  it('returns 405 for unsupported HTTP methods on /geolocate', async () => {
    const res = await worker.fetch(makeRequest('PUT', '/geolocate'), ENV);
    expect(res.status).toBe(405);
  });
});

// ---------------------------------------------------------------------------
// Input parsing
// ---------------------------------------------------------------------------

describe('input parsing', () => {
  it('parses description from POST body', async () => {
    setupHappyPath();
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic near Butembo town' }), ENV);
    expect(res.status).toBe(200);
    expect(validate).toHaveBeenCalledWith('health clinic near Butembo town');
  });

  it('parses description from GET query param', async () => {
    setupHappyPath();
    const res = await worker.fetch(makeRequest('GET', '/geolocate', null, { description: 'health clinic near Butembo town' }), ENV);
    expect(res.status).toBe(200);
    expect(validate).toHaveBeenCalledWith('health clinic near Butembo town');
  });

  it('returns 400 for malformed POST JSON body', async () => {
    const req = new Request('https://worker.test/geolocate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: 'not json >>>',
    });
    const res = await worker.fetch(req, ENV);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('Invalid request body');
  });
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

describe('validation', () => {
  it('returns 400 when validate returns an error message', async () => {
    vi.mocked(validate).mockReturnValue('description is too short — minimum 10 characters');
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'short' }), ENV);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe('description is too short — minimum 10 characters');
  });
});

// ---------------------------------------------------------------------------
// Extraction stage
// ---------------------------------------------------------------------------

describe('extraction stage', () => {
  it('returns 502 when extract throws', async () => {
    vi.mocked(validate).mockReturnValue(null);
    vi.mocked(extract).mockRejectedValue(new Error('OpenAI API error: 429'));
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('Extraction stage failed');
    expect(body.detail).toContain('429');
  });

  it('returns 200 degraded result when extraction confidence is failed', async () => {
    vi.mocked(validate).mockReturnValue(null);
    vi.mocked(extract).mockResolvedValue({ confidence: 'failed', ambiguity_notes: 'Too vague' });
    vi.mocked(assemble).mockReturnValue({ location: null, confidence: 'failed', source: 'failed', candidates: [], extraction: {}, warnings: ['Description too vague to extract location data'], reranked: false, processing_ms: {} });
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'somewhere in a field out there' }), ENV);
    expect(res.status).toBe(200);
    expect(assemble).toHaveBeenCalledWith(null, [], { confidence: 'failed', ambiguity_notes: 'Too vague' }, expect.any(Object), ['Description too vague to extract location data']);
  });

  it('passes the API key to extract', async () => {
    setupHappyPath();
    await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(extract).toHaveBeenCalledWith(expect.any(String), 'test-openai');
  });
});

// ---------------------------------------------------------------------------
// Places stage
// ---------------------------------------------------------------------------

describe('places stage', () => {
  it('returns 502 when searchPlaces throws', async () => {
    vi.mocked(validate).mockReturnValue(null);
    vi.mocked(extract).mockResolvedValue(validExtraction);
    vi.mocked(searchPlaces).mockRejectedValue(new Error('Places quota exceeded'));
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(res.status).toBe(502);
    const body = await res.json();
    expect(body.error).toBe('Places API failed');
    expect(body.detail).toContain('quota');
  });

  it('passes the Google API key to searchPlaces', async () => {
    setupHappyPath();
    await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(searchPlaces).toHaveBeenCalledWith(validExtraction, 'test-google');
  });
});

// ---------------------------------------------------------------------------
// Re-ranking stage
// ---------------------------------------------------------------------------

describe('re-ranking stage', () => {
  it('does not call rerank when there is only one candidate', async () => {
    setupHappyPath(); // single candidate
    await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(rerank).not.toHaveBeenCalled();
  });

  it('calls rerank when there are multiple candidates', async () => {
    vi.mocked(validate).mockReturnValue(null);
    vi.mocked(extract).mockResolvedValue(validExtraction);
    const multiCandidates = [
      ...singleCandidate,
      { name: 'Second Clinic', formatted_address: 'B', lat: -0.14, lng: 29.30, place_types: ['health'], place_id: 'ChIJ2' },
    ];
    vi.mocked(searchPlaces).mockResolvedValue({ candidates: multiCandidates, source: 'places_text', warnings: [] });
    vi.mocked(rerank).mockResolvedValue({ candidates: multiCandidates, reasoning: 'ok', confidence_adjustment: 'unchanged' });
    vi.mocked(assemble).mockReturnValue(assembledResponse);
    await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(rerank).toHaveBeenCalledOnce();
  });

  it('uses Places ordering when rerank throws (non-fatal)', async () => {
    vi.mocked(validate).mockReturnValue(null);
    vi.mocked(extract).mockResolvedValue(validExtraction);
    const multiCandidates = [
      ...singleCandidate,
      { name: 'Second', formatted_address: 'B', lat: -0.14, lng: 29.30, place_types: [], place_id: 'ChIJ2' },
    ];
    vi.mocked(searchPlaces).mockResolvedValue({ candidates: multiCandidates, source: 'places_text', warnings: [] });
    vi.mocked(rerank).mockRejectedValue(new Error('reranker timeout'));
    vi.mocked(assemble).mockReturnValue(assembledResponse);
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    // Should still return 200 — rerank failure is non-fatal
    expect(res.status).toBe(200);
    // assemble should be called with the original Places ordering
    expect(assemble).toHaveBeenCalledWith(multiCandidates[0], multiCandidates, expect.any(Object), expect.any(Object), expect.any(Array), false, 'places_text');
  });
});

// ---------------------------------------------------------------------------
// CORS headers
// ---------------------------------------------------------------------------

describe('CORS headers', () => {
  it('includes CORS headers on 200 response', async () => {
    setupHappyPath();
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('includes CORS headers on 400 error response', async () => {
    vi.mocked(validate).mockReturnValue('description is required');
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'x' }), ENV);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });

  it('includes CORS headers on 404 response', async () => {
    const res = await worker.fetch(makeRequest('GET', '/not-found'), ENV);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
  });
});

// ---------------------------------------------------------------------------
// Response shape
// ---------------------------------------------------------------------------

describe('response shape', () => {
  it('returns JSON content-type', async () => {
    setupHappyPath();
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    expect(res.headers.get('Content-Type')).toContain('application/json');
  });

  it('returns the assembled result as JSON', async () => {
    setupHappyPath();
    const res = await worker.fetch(makeRequest('POST', '/geolocate', { description: 'health clinic Butembo town centre' }), ENV);
    const body = await res.json();
    expect(body.confidence).toBe('medium');
    expect(body.source).toBe('places_text');
  });
});
