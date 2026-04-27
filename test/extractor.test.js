import { describe, it, expect, vi, beforeEach } from 'vitest';
import { extract } from '../src/extractor.js';

const VALID_EXTRACTION = {
  primary_query: 'health clinic Butembo North Kivu DRC',
  anchor_place: 'Butembo',
  place_type: 'health clinic',
  spatial_offset: { direction: 'behind', reference: 'main market', distance_m: 3000 },
  admin_context: { country: 'Democratic Republic of Congo', region: 'North Kivu' },
  confidence: 'medium',
  language_detected: 'en',
  ambiguity_notes: 'Multiple markets in Butembo centre',
};

function mockFetchSuccess(content) {
  return vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: () => Promise.resolve({
      choices: [{ message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }],
    }),
  });
}

function mockFetchError(status) {
  return vi.fn().mockResolvedValue({
    ok: false,
    status,
    json: () => Promise.resolve({ error: { message: 'API error' } }),
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('extract', () => {
  it('returns the parsed extraction object on success', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess(VALID_EXTRACTION));
    const result = await extract('health clinic behind main market 3km from Butembo', 'test-key');
    expect(result).toEqual(VALID_EXTRACTION);
  });

  it('sends request to the correct OpenAI endpoint', async () => {
    const mockFetch = mockFetchSuccess(VALID_EXTRACTION);
    vi.stubGlobal('fetch', mockFetch);
    await extract('test description that is long enough', 'my-api-key');
    const [url] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/chat/completions');
  });

  it('uses gpt-4o model with temperature 0 and json_object response format', async () => {
    const mockFetch = mockFetchSuccess(VALID_EXTRACTION);
    vi.stubGlobal('fetch', mockFetch);
    await extract('test description long enough here', 'key');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    expect(body.model).toBe('gpt-4o');
    expect(body.temperature).toBe(0);
    expect(body.response_format).toEqual({ type: 'json_object' });
  });

  it('sets the Authorization header with the API key', async () => {
    const mockFetch = mockFetchSuccess(VALID_EXTRACTION);
    vi.stubGlobal('fetch', mockFetch);
    await extract('test description long enough here', 'sk-test-key-123');
    const { headers } = mockFetch.mock.calls[0][1];
    expect(headers.Authorization).toBe('Bearer sk-test-key-123');
  });

  it('sends description as the user message content', async () => {
    const mockFetch = mockFetchSuccess(VALID_EXTRACTION);
    vi.stubGlobal('fetch', mockFetch);
    const description = 'health clinic behind the main market near Butembo';
    await extract(description, 'key');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    const userMsg = body.messages.find(m => m.role === 'user');
    expect(userMsg.content).toBe(description);
  });

  it('includes a system message', async () => {
    const mockFetch = mockFetchSuccess(VALID_EXTRACTION);
    vi.stubGlobal('fetch', mockFetch);
    await extract('some location description here', 'key');
    const body = JSON.parse(mockFetch.mock.calls[0][1].body);
    const sysMsg = body.messages.find(m => m.role === 'system');
    expect(sysMsg).toBeDefined();
    expect(sysMsg.content).toContain('extraction');
  });

  it('throws with status code when OpenAI returns a 429', async () => {
    vi.stubGlobal('fetch', mockFetchError(429));
    await expect(extract('some description for testing', 'key')).rejects.toThrow('OpenAI API error: 429');
  });

  it('throws with status code when OpenAI returns a 500', async () => {
    vi.stubGlobal('fetch', mockFetchError(500));
    await expect(extract('some description for testing', 'key')).rejects.toThrow('OpenAI API error: 500');
  });

  it('throws when the response content is not valid JSON', async () => {
    vi.stubGlobal('fetch', mockFetchSuccess('not { valid } json >>>'));
    await expect(extract('some description for testing', 'key')).rejects.toThrow('Extractor returned invalid JSON');
  });

  it('handles confidence=failed extraction correctly (returns parsed object)', async () => {
    const failedExtraction = { confidence: 'failed', ambiguity_notes: 'No geocodable info found' };
    vi.stubGlobal('fetch', mockFetchSuccess(failedExtraction));
    const result = await extract('somewhere in a field', 'key');
    expect(result.confidence).toBe('failed');
  });
});
