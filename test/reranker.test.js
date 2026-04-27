import { describe, it, expect, vi, beforeEach } from 'vitest';
import { rerank } from '../src/reranker.js';

const candidates = [
  { name: 'Alpha Clinic', formatted_address: 'Street A, Butembo', lat: -0.13, lng: 29.29, place_types: ['health'] },
  { name: 'Beta Market', formatted_address: 'Street B, Butembo', lat: -0.14, lng: 29.30, place_types: ['market'] },
  { name: 'Gamma Hospital', formatted_address: 'Street C, Butembo', lat: -0.15, lng: 29.31, place_types: ['hospital'] },
];

function mockFetchSuccess(content) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({
      choices: [{ message: { content: JSON.stringify(content) } }],
    }),
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('rerank', () => {
  it('places the best candidate first in the returned list', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess({ best_index: 2, reasoning: 'Gamma matches best', confidence_adjustment: 'unchanged' }));
    const result = await rerank('health clinic near Butembo', candidates, 'key');
    expect(result.candidates[0].name).toBe('Gamma Hospital');
  });

  it('keeps the rest of the candidates after the best', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess({ best_index: 2, reasoning: 'Gamma matches', confidence_adjustment: 'unchanged' }));
    const result = await rerank('health clinic near Butembo', candidates, 'key');
    expect(result.candidates).toHaveLength(3);
    expect(result.candidates.map(c => c.name)).not.toContain('Gamma Hospital'.slice(1)); // rest order varies
    expect(result.candidates.slice(1).map(c => c.name)).toContain('Alpha Clinic');
    expect(result.candidates.slice(1).map(c => c.name)).toContain('Beta Market');
  });

  it('returns unchanged order when best_index is 0', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess({ best_index: 0, reasoning: 'Alpha is best', confidence_adjustment: 'upgrade' }));
    const result = await rerank('health clinic near Butembo', candidates, 'key');
    expect(result.candidates[0].name).toBe('Alpha Clinic');
    expect(result.candidates[1].name).toBe('Beta Market');
    expect(result.candidates[2].name).toBe('Gamma Hospital');
  });

  it('selects the middle candidate correctly', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess({ best_index: 1, reasoning: 'Beta matches', confidence_adjustment: 'downgrade' }));
    const result = await rerank('market near Butembo', candidates, 'key');
    expect(result.candidates[0].name).toBe('Beta Market');
  });

  it('passes description and all candidates to OpenAI', async () => {
    const mockFetch = mockFetchSuccess({ best_index: 0, reasoning: 'ok', confidence_adjustment: 'unchanged' });
    vi.stubGlobal('fetch', mockFetch);
    await rerank('my clinic description', candidates, 'test-key');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    const userMsg = body.messages.find(m => m.role === 'user');
    const payload = JSON.parse(userMsg.content);
    expect(payload.description).toBe('my clinic description');
    expect(payload.candidates).toHaveLength(3);
    expect(payload.candidates[0].name).toBe('Alpha Clinic');
  });

  it('includes the candidate index in the sent payload', async () => {
    const mockFetch = mockFetchSuccess({ best_index: 0, reasoning: 'ok', confidence_adjustment: 'unchanged' });
    vi.stubGlobal('fetch', mockFetch);
    await rerank('description', candidates, 'key');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    const userMsg = body.messages.find(m => m.role === 'user');
    const payload = JSON.parse(userMsg.content);
    expect(payload.candidates[0].index).toBe(0);
    expect(payload.candidates[2].index).toBe(2);
  });

  it('uses gpt-4o with temperature=0 and json_object format', async () => {
    const mockFetch = mockFetchSuccess({ best_index: 0, reasoning: 'ok', confidence_adjustment: 'unchanged' });
    vi.stubGlobal('fetch', mockFetch);
    await rerank('description', candidates, 'key');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.model).toBe('gpt-4o');
    expect(body.temperature).toBe(0);
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('sets Authorization header with the API key', async () => {
    const mockFetch = mockFetchSuccess({ best_index: 0, reasoning: 'ok', confidence_adjustment: 'unchanged' });
    vi.stubGlobal('fetch', mockFetch);
    await rerank('description', candidates, 'my-api-key');
    const { headers } = mockFetch.mock.calls[0][1];
    expect(headers.Authorization).toBe('Bearer my-api-key');
  });

  it('returns the reasoning from the LLM response', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess({ best_index: 0, reasoning: 'Strong semantic match on clinic type', confidence_adjustment: 'upgrade' }));
    const result = await rerank('description', candidates, 'key');
    expect(result.reasoning).toBe('Strong semantic match on clinic type');
  });

  it('returns confidence_adjustment from the LLM response', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess({ best_index: 0, reasoning: 'ok', confidence_adjustment: 'downgrade' }));
    const result = await rerank('description', candidates, 'key');
    expect(result.confidence_adjustment).toBe('downgrade');
  });

  it('throws with status code when OpenAI returns 500', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, json: () => Promise.resolve({}) }));
    await expect(rerank('description', candidates, 'key')).rejects.toThrow('OpenAI reranker error: 500');
  });

  it('throws with status code when OpenAI returns 401', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 401, json: () => Promise.resolve({}) }));
    await expect(rerank('description', candidates, 'key')).rejects.toThrow('OpenAI reranker error: 401');
  });
});
