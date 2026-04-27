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
