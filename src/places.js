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
          formatted_address: [extraction.anchor_place, extraction.admin_context?.country].filter(Boolean).join(', '),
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
  const url = `${GEOCODING_URL}?address=${encodeURIComponent(query)}&key=${encodeURIComponent(apiKey)}`;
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
