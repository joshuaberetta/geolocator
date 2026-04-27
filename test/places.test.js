import { describe, it, expect, vi, beforeEach } from 'vitest';
import { searchPlaces } from '../src/places.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const mockRawPlace = (overrides = {}) => ({
  id: 'ChIJ123',
  displayName: { text: 'Centre de Santé Kimemi' },
  formattedAddress: 'Avenue Kimemi, Butembo, DRC',
  location: { latitude: -0.1302, longitude: 29.2921 },
  types: ['health', 'establishment'],
  ...overrides,
});

const expectedNormalisedPlace = {
  name: 'Centre de Santé Kimemi',
  formatted_address: 'Avenue Kimemi, Butembo, DRC',
  lat: -0.1302,
  lng: 29.2921,
  place_types: ['health', 'establishment'],
  place_id: 'ChIJ123',
};

const baseExtraction = {
  primary_query: 'health clinic Butembo',
  anchor_place: 'Butembo',
  place_type: 'health clinic',
  spatial_offset: null,
  admin_context: { country: 'Democratic Republic of Congo' },
};

const anchorGeoResponse = {
  results: [{ geometry: { location: { lat: -0.13, lng: 29.29 } } }],
};

// ---------------------------------------------------------------------------
// Fetch mock helper — routes by URL
// ---------------------------------------------------------------------------

function makeFetchRouter(handlers) {
  return vi.fn().mockImplementation(async (url, _options) => {
    for (const [pattern, data] of handlers) {
      if (url.includes(pattern)) {
        return { ok: true, json: async () => data };
      }
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('searchPlaces', () => {
  describe('primary path — text search succeeds', () => {
    it('returns normalised candidates with source=places_text', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [mockRawPlace()] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.source).toBe('places_text');
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]).toEqual(expectedNormalisedPlace);
    });

    it('caps candidates at 3 even when Places returns more', async () => {
      const places = [mockRawPlace(), mockRawPlace({ id: 'B' }), mockRawPlace({ id: 'C' }), mockRawPlace({ id: 'D' })];
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.candidates).toHaveLength(3);
    });

    it('includes the country in the text search query', async () => {
      const mockFetch = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ places: [mockRawPlace()] }) });
      vi.stubGlobal('fetch', mockFetch);
      await searchPlaces(baseExtraction, 'api-key');
      const body = JSON.parse(mockFetch.mock.calls[0][1].body);
      expect(body.textQuery).toContain('Democratic Republic of Congo');
      expect(body.textQuery).toContain('health clinic Butembo');
    });

    it('returns empty warnings on primary hit', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [mockRawPlace()] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.warnings).toEqual([]);
    });
  });

  describe('secondary path — nearby search', () => {
    it('returns source=places_nearby when text search fails but nearby succeeds', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
        ['geocode/json', anchorGeoResponse],
        ['searchNearby', { places: [mockRawPlace()] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.source).toBe('places_nearby');
      expect(result.candidates).toHaveLength(1);
    });

    it('adds a warning when falling back to nearby search', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
        ['geocode/json', anchorGeoResponse],
        ['searchNearby', { places: [mockRawPlace()] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.warnings.some(w => w.includes('nearby search'))).toBe(true);
    });

    it('uses spatial_offset.distance_m as the search radius', async () => {
      const extractionWithOffset = { ...baseExtraction, spatial_offset: { distance_m: 3000 } };
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [] }) })           // textSearch
        .mockResolvedValueOnce({ ok: true, json: async () => anchorGeoResponse })           // geocodeAnchor
        .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [mockRawPlace()] }) }); // nearbySearch
      vi.stubGlobal('fetch', mockFetch);
      await searchPlaces(extractionWithOffset, 'api-key');
      const nearbyBody = JSON.parse(mockFetch.mock.calls[2][1].body);
      expect(nearbyBody.locationRestriction.circle.radius).toBe(3000);
    });

    it('defaults radius to 500m when no spatial_offset', async () => {
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [] }) })
        .mockResolvedValueOnce({ ok: true, json: async () => anchorGeoResponse })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [mockRawPlace()] }) });
      vi.stubGlobal('fetch', mockFetch);
      await searchPlaces({ ...baseExtraction, spatial_offset: null }, 'api-key');
      const nearbyBody = JSON.parse(mockFetch.mock.calls[2][1].body);
      expect(nearbyBody.locationRestriction.circle.radius).toBe(500);
    });

    it('sets includedTypes based on place_type when present', async () => {
      const mockFetch = vi.fn()
        .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [] }) })
        .mockResolvedValueOnce({ ok: true, json: async () => anchorGeoResponse })
        .mockResolvedValueOnce({ ok: true, json: async () => ({ places: [mockRawPlace()] }) });
      vi.stubGlobal('fetch', mockFetch);
      await searchPlaces(baseExtraction, 'api-key');
      const nearbyBody = JSON.parse(mockFetch.mock.calls[2][1].body);
      expect(nearbyBody.includedTypes).toEqual(['health']);
    });
  });

  describe('fallback path — anchor geocode only', () => {
    it('returns source=fallback_geocode when text and nearby both fail', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
        ['geocode/json', anchorGeoResponse],
        ['searchNearby', { places: [] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.source).toBe('fallback_geocode');
    });

    it('returns a single fallback candidate with anchor coords', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
        ['geocode/json', anchorGeoResponse],
        ['searchNearby', { places: [] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0].name).toBe('Butembo');
      expect(result.candidates[0].lat).toBe(-0.13);
      expect(result.candidates[0].lng).toBe(29.29);
      expect(result.candidates[0].place_id).toBeNull();
      expect(result.candidates[0].place_types).toEqual(['fallback']);
    });

    it('adds warning messages for each fallback step', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
        ['geocode/json', anchorGeoResponse],
        ['searchNearby', { places: [] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.warnings).toHaveLength(2);
    });
  });

  describe('failed path — no usable result', () => {
    it('returns source=failed when there is no anchor_place', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
      ]));
      const result = await searchPlaces({ ...baseExtraction, anchor_place: null }, 'api-key');
      expect(result.source).toBe('failed');
      expect(result.candidates).toEqual([]);
    });

    it('returns source=failed when anchor geocode returns no results', async () => {
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [] }],
        ['geocode/json', { results: [] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.source).toBe('failed');
    });
  });

  describe('normalisation', () => {
    it('handles missing displayName gracefully', async () => {
      const place = mockRawPlace({ displayName: undefined });
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [place] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.candidates[0].name).toBeNull();
    });

    it('handles missing types gracefully', async () => {
      const place = mockRawPlace({ types: undefined });
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [place] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.candidates[0].place_types).toEqual([]);
    });

    it('handles missing location gracefully', async () => {
      const place = mockRawPlace({ location: undefined });
      vi.stubGlobal('fetch', makeFetchRouter([
        ['searchText', { places: [place] }],
      ]));
      const result = await searchPlaces(baseExtraction, 'api-key');
      expect(result.candidates[0].lat).toBeNull();
      expect(result.candidates[0].lng).toBeNull();
    });
  });
});
