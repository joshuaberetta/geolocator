# Voice Input Feature Plan

Adds a microphone button to the UI so field workers can speak a location description instead of typing it. The audio is transcribed server-side via OpenAI Whisper, the resulting text is shown for review, then the existing extraction → Places → reranker pipeline runs unchanged.

---

## Revised pipeline

```
[browser]                          [worker]
  │                                    │
  ├─ tap 🎤 → MediaRecorder starts     │
  ├─ tap ⏹ → audio blob ready         │
  ├─── POST /transcribe ─────────────► │
  │    multipart/form-data             ├─ transcriber.js
  │    field: audio (blob)             │    └─ Whisper API → text
  │◄── { transcription } ─────────────┤
  │                                    │
  ├─ text appears in textarea (editable)
  ├─ user reviews / edits if needed    │
  ├─── POST /geolocate ──────────────► │  (unchanged pipeline)
  │    { description: transcription }  ├─ validator → extractor → places → reranker → assembler
  │◄── { location, candidates, … } ───┤
```

Two separate endpoints keep concerns clean and let the user edit the transcription before committing to a geocode request.

---

## New file: `src/transcriber.js`

Single exported function. Forwards the audio blob to the Whisper API as a multipart upload, returns the transcript string.

```js
// src/transcriber.js

const WHISPER_ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';
const WHISPER_MODEL    = 'whisper-1';

// Whisper accepts a prompt to bias recognition toward relevant vocabulary.
// Field-location terms and language hints improve accuracy on short clips.
const WHISPER_PROMPT =
  'A field worker describing a humanitarian site location. ' +
  'May include place names, landmarks, distances, and cardinal directions. ' +
  'Languages include English, French, Arabic, Swahili, Portuguese.';

export async function transcribe(audioBlob, apiKey) {
  const form = new FormData();
  form.append('file', audioBlob, audioBlob.name ?? 'audio.webm');
  form.append('model', WHISPER_MODEL);
  form.append('prompt', WHISPER_PROMPT);
  // response_format defaults to json → { text: "…" }

  const response = await fetch(WHISPER_ENDPOINT, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
  });

  if (!response.ok) {
    throw new Error(`Whisper API error: ${response.status}`);
  }

  const data = await response.json();
  return data.text.trim();
}
```

**Notes**
- No `Content-Type` header is set manually; the `fetch` + `FormData` pair sets the correct `multipart/form-data; boundary=…` automatically. This is the same pattern as the existing OpenAI calls in `extractor.js`.
- `audioBlob.name` is preserved so Whisper can infer the codec. Fallback to `audio.webm`.
- Whisper's 25 MB limit is enforced in the new endpoint handler (see below).

---

## Changes to `src/index.js`

Add a `POST /transcribe` route above the existing `/geolocate` block.

```js
import { transcribe } from './transcriber.js';

// …inside fetch handler, after the UI route:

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

  // Guard against excessively large uploads (Whisper limit is 25 MB)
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
```

No new secrets are needed — the existing `OPENAI_API_KEY` covers Whisper.

---

## Changes to `src/ui.js`

### New elements

| Element | Purpose |
|---|---|
| `<button id="record-btn">` | Start / stop recording |
| `<div id="record-status">` | "Recording…" / "Processing…" live label |
| Existing `<textarea>` | Populated with transcription for review |
| Existing submit `<button>` | Unchanged; enabled once textarea has content |

### UI state machine

```
idle
 └─► recording   (user taps 🎤)
      └─► processing  (user taps ⏹, POST /transcribe in-flight)
           └─► review      (transcription in textarea, user may edit)
                └─► submitting  (POST /geolocate in-flight)
                     └─► result / idle
```

### Client-side JS additions (inside the existing `<script>` block)

```js
let mediaRecorder = null;
let audioChunks   = [];

const recordBtn    = document.getElementById('record-btn');
const recordStatus = document.getElementById('record-status');
const textarea     = document.getElementById('description');
const submitBtn    = document.getElementById('submit-btn');

recordBtn.addEventListener('click', async () => {
  if (mediaRecorder && mediaRecorder.state === 'recording') {
    // ── Stop ──
    mediaRecorder.stop();
    return;
  }

  // ── Start ──
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    recordStatus.textContent = 'Microphone access denied.';
    return;
  }

  audioChunks = [];
  // Prefer webm/opus; Safari will fall back to its own supported type.
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
    ? 'audio/webm;codecs=opus'
    : '';
  mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});

  mediaRecorder.ondataavailable = e => { if (e.data.size > 0) audioChunks.push(e.data); };

  mediaRecorder.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    recordBtn.textContent  = '🎤 Record';
    recordStatus.textContent = 'Processing…';
    submitBtn.disabled = true;

    const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });

    // Client-side size guard (matches server limit)
    if (blob.size > 25 * 1024 * 1024) {
      recordStatus.textContent = 'Recording too large. Please try a shorter clip.';
      return;
    }

    const form = new FormData();
    form.append('audio', blob, 'audio.webm');

    try {
      const res  = await fetch('/transcribe', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? res.status);

      textarea.value       = data.transcription;
      submitBtn.disabled   = false;
      recordStatus.textContent = 'Transcription complete. Review and submit ↓';
    } catch (err) {
      recordStatus.textContent = `Transcription error: ${err.message}`;
    }
  };

  mediaRecorder.start();
  recordBtn.textContent    = '⏹ Stop';
  recordStatus.textContent = 'Recording…';
  submitBtn.disabled       = true;
});
```

---

## New test file: `test/transcriber.test.js`

Mirrors the structure of `test/extractor.test.js`.

```js
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { transcribe } from '../src/transcriber.js';

const MOCK_KEY  = 'sk-test';
const MOCK_TEXT = 'Health clinic behind the main market, near the water tower.';

function mockBlob() {
  return Object.assign(new Blob(['audio'], { type: 'audio/webm' }), { name: 'audio.webm', size: 1024 });
}

beforeEach(() => { vi.restoreAllMocks(); });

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
});
```

---

## `wrangler.toml` — no changes required

`OPENAI_API_KEY` already covers Whisper. No new bindings or secrets.

---

## Implementation order

1. **`src/transcriber.js`** — new module, self-contained, no side-effects on existing code
2. **`test/transcriber.test.js`** — write & pass tests before touching other files
3. **`src/index.js`** — add `POST /transcribe` route (import + handler block only)
4. **`src/ui.js`** — add record button HTML + client JS state machine
5. Manual smoke test: record a short clip, verify transcription appears in textarea, submit, verify geocode result

---

## Edge cases & constraints

| Concern | Handling |
|---|---|
| Browser lacks `MediaRecorder` (rare) | Hide record button; `typeof MediaRecorder === 'undefined'` guard on page load |
| User denies microphone | `getUserMedia` catch → display message in `record-status` |
| Safari codec differences | `MediaRecorder.isTypeSupported` check; fallback to browser default |
| Whisper 25 MB limit | Checked client-side (Blob.size) and server-side (audioFile.size) |
| Network drop during upload | `fetch` catch in `onstop` → error shown in `record-status` |
| Very short / silent clips | Whisper returns empty or near-empty text → existing `validate()` rejects it with a meaningful error |
| Non-English audio | Whisper auto-detects language; `WHISPER_PROMPT` biases toward field-location vocabulary across languages |
| Concurrent recordings | `mediaRecorder` reference is module-scoped; clicking Record while one is active is a no-op until the previous one stops |
