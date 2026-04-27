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
