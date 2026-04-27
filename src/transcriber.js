const WHISPER_ENDPOINT = 'https://api.openai.com/v1/audio/transcriptions';
const WHISPER_MODEL = 'whisper-1';

// Biases recognition toward field-location vocabulary across common languages.
const WHISPER_PROMPT =
  'A field worker describing a humanitarian site location. ' +
  'May include place names, landmarks, distances, and cardinal directions. ' +
  'Languages include English, French, Arabic, Swahili, Portuguese.';

export async function transcribe(audioBlob, apiKey) {
  const form = new FormData();
  form.append('file', audioBlob, audioBlob.name ?? 'audio.webm');
  form.append('model', WHISPER_MODEL);
  form.append('prompt', WHISPER_PROMPT);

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
