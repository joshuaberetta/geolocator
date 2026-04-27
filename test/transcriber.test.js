import { describe, it, expect, vi, beforeEach } from 'vitest';
import { transcribe } from '../src/transcriber.js';

const MOCK_KEY = 'sk-test';
const MOCK_TEXT = 'Health clinic behind the main market, near the water tower.';

function mockBlob() {
  return Object.assign(new Blob(['audio'], { type: 'audio/webm' }), {
    name: 'audio.webm',
  });
}

beforeEach(() => {
  vi.unstubAllGlobals();
});

describe('transcribe()', () => {
  it('returns trimmed transcript text on success', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: `  ${MOCK_TEXT}  ` }),
    }));

    const result = await transcribe(mockBlob(), MOCK_KEY);
    expect(result).toBe(MOCK_TEXT);
  });

  it('throws on non-OK Whisper response', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 429 }));
    await expect(transcribe(mockBlob(), MOCK_KEY)).rejects.toThrow('Whisper API error: 429');
  });

  it('sends Authorization header with Bearer token', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: MOCK_TEXT }),
    });
    vi.stubGlobal('fetch', mockFetch);

    await transcribe(mockBlob(), MOCK_KEY);

    const [, init] = mockFetch.mock.calls[0];
    expect(init.headers.Authorization).toBe(`Bearer ${MOCK_KEY}`);
  });

  it('POSTs to the Whisper endpoint', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: MOCK_TEXT }),
    });
    vi.stubGlobal('fetch', mockFetch);

    await transcribe(mockBlob(), MOCK_KEY);

    const [url, init] = mockFetch.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    expect(init.method).toBe('POST');
  });

  it('appends model and prompt fields to the form', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: MOCK_TEXT }),
    });
    vi.stubGlobal('fetch', mockFetch);

    await transcribe(mockBlob(), MOCK_KEY);

    const [, init] = mockFetch.mock.calls[0];
    const body = init.body;
    expect(body.get('model')).toBe('whisper-1');
    expect(body.get('prompt')).toContain('field worker');
  });

  it('appends the audio file to the form', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: MOCK_TEXT }),
    });
    vi.stubGlobal('fetch', mockFetch);

    const blob = mockBlob();
    await transcribe(blob, MOCK_KEY);

    const [, init] = mockFetch.mock.calls[0];
    expect(init.body.get('file')).toBeTruthy();
  });
});
