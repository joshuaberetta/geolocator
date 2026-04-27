import { describe, it, expect } from 'vitest';
import { assemble } from '../src/assembler.js';

const baseExtraction = {
  confidence: 'high',
  primary_query: 'health clinic Butembo',
  anchor_place: 'Butembo',
  place_type: 'health clinic',
  spatial_offset: null,
  admin_context: { country: 'Democratic Republic of Congo', region: 'North Kivu' },
  language_detected: 'en',
  ambiguity_notes: null,
};

const baseCandidate = {
  name: 'Centre de Santé Kimemi',
  formatted_address: 'Avenue Kimemi, Butembo, DRC',
  lat: -0.1302,
  lng: 29.2921,
  place_types: ['health', 'establishment'],
  place_id: 'ChIJ123',
};

const baseTimings = { extraction: 100, places_primary: 200, reranking: 0 };

describe('assemble', () => {
  describe('location field', () => {
    it('populates location from topResult', () => {
      const result = assemble(baseCandidate, [baseCandidate], baseExtraction, baseTimings, [], false, 'places_text');
      expect(result.location).toEqual({
        lat: -0.1302,
        lng: 29.2921,
        formatted_address: 'Avenue Kimemi, Butembo, DRC',
        place_id: 'ChIJ123',
      });
    });

    it('sets location to null when topResult is null', () => {
      const result = assemble(null, [], baseExtraction, baseTimings, [], false, 'places_text');
      expect(result.location).toBeNull();
    });

    it('sets place_id to null when missing on topResult', () => {
      const candidate = { ...baseCandidate, place_id: null };
      const result = assemble(candidate, [candidate], baseExtraction, baseTimings, [], false, 'places_text');
      expect(result.location.place_id).toBeNull();
    });
  });

  describe('confidence derivation', () => {
    it('uses extraction confidence for places_text source', () => {
      const result = assemble(baseCandidate, [baseCandidate], { ...baseExtraction, confidence: 'medium' }, baseTimings, [], false, 'places_text');
      expect(result.confidence).toBe('medium');
    });

    it('uses extraction confidence for places_nearby source', () => {
      const result = assemble(baseCandidate, [baseCandidate], { ...baseExtraction, confidence: 'high' }, baseTimings, [], false, 'places_nearby');
      expect(result.confidence).toBe('high');
    });

    it('downgrades confidence to low for fallback_geocode regardless of extraction', () => {
      const result = assemble(baseCandidate, [baseCandidate], { ...baseExtraction, confidence: 'high' }, baseTimings, [], false, 'fallback_geocode');
      expect(result.confidence).toBe('low');
    });

    it('sets confidence to failed when source is failed', () => {
      const result = assemble(null, [], baseExtraction, baseTimings, [], false, 'failed');
      expect(result.confidence).toBe('failed');
    });

    it('sets confidence to failed when topResult is null even if source is places_text', () => {
      const result = assemble(null, [], { ...baseExtraction, confidence: 'high' }, baseTimings, [], false, 'places_text');
      expect(result.confidence).toBe('failed');
    });

    it('defaults extraction confidence to low when undefined', () => {
      const result = assemble(baseCandidate, [baseCandidate], {}, baseTimings, [], false, 'places_text');
      expect(result.confidence).toBe('low');
    });
  });

  describe('processing_ms field', () => {
    it('computes total from timings when total is not provided', () => {
      const result = assemble(baseCandidate, [], baseExtraction, { extraction: 100, places_primary: 200, reranking: 50 }, [], false, 'places_text');
      expect(result.processing_ms.total).toBe(350);
    });

    it('uses provided total and does not recompute', () => {
      const result = assemble(baseCandidate, [], baseExtraction, { ...baseTimings, total: 999 }, [], false, 'places_text');
      expect(result.processing_ms.total).toBe(999);
    });

    it('spreads all timing keys into processing_ms', () => {
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings, [], false, 'places_text');
      expect(result.processing_ms.extraction).toBe(100);
      expect(result.processing_ms.places_primary).toBe(200);
      expect(result.processing_ms.reranking).toBe(0);
    });
  });

  describe('defaults', () => {
    it('defaults warnings to empty array', () => {
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings);
      expect(result.warnings).toEqual([]);
    });

    it('defaults reranked to false', () => {
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings);
      expect(result.reranked).toBe(false);
    });

    it('defaults source to failed', () => {
      const result = assemble(null, [], baseExtraction, baseTimings);
      expect(result.source).toBe('failed');
    });
  });

  describe('pass-through fields', () => {
    it('passes warnings through', () => {
      const warnings = ['warning one', 'warning two'];
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings, warnings, false, 'places_text');
      expect(result.warnings).toBe(warnings);
    });

    it('passes reranked=true through', () => {
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings, [], true, 'places_text');
      expect(result.reranked).toBe(true);
    });

    it('passes source through', () => {
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings, [], false, 'places_nearby');
      expect(result.source).toBe('places_nearby');
    });

    it('includes all candidates in output', () => {
      const second = { ...baseCandidate, name: 'Other Place', place_id: 'ChIJ456' };
      const result = assemble(baseCandidate, [baseCandidate, second], baseExtraction, baseTimings, [], false, 'places_text');
      expect(result.candidates).toHaveLength(2);
      expect(result.candidates[1].name).toBe('Other Place');
    });

    it('passes extraction object through unchanged', () => {
      const result = assemble(baseCandidate, [], baseExtraction, baseTimings, [], false, 'places_text');
      expect(result.extraction).toBe(baseExtraction);
    });
  });
});
