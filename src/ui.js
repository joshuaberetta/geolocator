export function renderUI() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Geolocator</title>
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }

    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      background: #f4f5f7;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      color: #1a1a2e;
    }

    .card {
      background: #fff;
      border-radius: 12px;
      box-shadow: 0 4px 24px rgba(0,0,0,0.10);
      padding: 32px;
      width: 100%;
      max-width: 640px;
    }

    h1 {
      font-size: 1.4rem;
      font-weight: 700;
      margin-bottom: 4px;
    }

    .subtitle {
      font-size: 0.875rem;
      color: #666;
      margin-bottom: 20px;
    }

    .textarea-wrap {
      position: relative;
    }

    textarea {
      width: 100%;
      padding: 12px;
      padding-bottom: 44px;
      border: 1.5px solid #d1d5db;
      border-radius: 8px;
      font-size: 0.95rem;
      font-family: inherit;
      resize: vertical;
      line-height: 1.5;
      transition: border-color 0.15s;
      min-height: 120px;
    }

    textarea:focus {
      outline: none;
      border-color: #4f46e5;
    }

    button {
      margin-top: 12px;
      width: 100%;
      padding: 11px;
      background: #4f46e5;
      color: #fff;
      font-size: 1rem;
      font-weight: 600;
      border: none;
      border-radius: 8px;
      cursor: pointer;
      transition: background 0.15s;
    }

    button:hover:not(:disabled) { background: #4338ca; }
    button:disabled { background: #a5b4fc; cursor: not-allowed; }

    .error-banner {
      display: none;
      margin-top: 16px;
      padding: 12px 14px;
      background: #fef2f2;
      border: 1px solid #fca5a5;
      border-radius: 8px;
      color: #b91c1c;
      font-size: 0.9rem;
    }

    .result-area {
      display: none;
      margin-top: 20px;
    }

    .location-block {
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      padding: 14px 16px;
      margin-bottom: 12px;
    }

    .location-address {
      font-size: 1rem;
      font-weight: 600;
      margin-bottom: 6px;
    }

    .location-coords {
      font-family: 'SFMono-Regular', Consolas, monospace;
      font-size: 0.85rem;
      color: #475569;
      cursor: pointer;
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      background: #e2e8f0;
      transition: background 0.15s;
    }

    .location-coords:hover { background: #cbd5e1; }

    .badges {
      display: flex;
      gap: 8px;
      margin-top: 10px;
      flex-wrap: wrap;
    }

    .badge {
      display: inline-block;
      padding: 3px 10px;
      border-radius: 99px;
      font-size: 0.78rem;
      font-weight: 600;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    .badge-high    { background: #dcfce7; color: #15803d; }
    .badge-medium  { background: #fef9c3; color: #92400e; }
    .badge-low     { background: #ffedd5; color: #9a3412; }
    .badge-failed  { background: #fee2e2; color: #991b1b; }
    .badge-source  { background: #e0e7ff; color: #3730a3; }

    .warnings {
      margin-bottom: 12px;
    }

    .warnings-title {
      font-size: 0.8rem;
      font-weight: 600;
      color: #92400e;
      margin-bottom: 4px;
    }

    .warnings ul {
      padding-left: 18px;
      font-size: 0.85rem;
      color: #78350f;
    }

    details {
      border: 1px solid #e2e8f0;
      border-radius: 8px;
      margin-bottom: 10px;
      overflow: hidden;
    }

    summary {
      padding: 10px 14px;
      font-size: 0.875rem;
      font-weight: 600;
      cursor: pointer;
      background: #f8fafc;
      user-select: none;
    }

    summary:hover { background: #f1f5f9; }

    .details-body {
      padding: 12px 14px;
      font-size: 0.85rem;
    }

    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 0.82rem;
    }

    th, td {
      text-align: left;
      padding: 6px 8px;
      border-bottom: 1px solid #f1f5f9;
    }

    th {
      font-weight: 600;
      color: #64748b;
      font-size: 0.75rem;
      text-transform: uppercase;
      letter-spacing: 0.04em;
    }

    tr:last-child td { border-bottom: none; }

    pre {
      background: #f8fafc;
      border-radius: 6px;
      padding: 10px;
      overflow-x: auto;
      font-size: 0.78rem;
      line-height: 1.5;
      white-space: pre-wrap;
      word-break: break-word;
    }

    .timing {
      font-size: 0.78rem;
      color: #94a3b8;
      text-align: right;
      margin-top: 8px;
    }

    .examples-wrap {
      margin-top: 12px;
      overflow-x: auto;
      /* hide scrollbar track but keep scroll */
      scrollbar-width: none;
    }

    .examples-wrap::-webkit-scrollbar { display: none; }

    .examples {
      display: grid;
      grid-template-rows: repeat(2, auto);
      grid-auto-flow: column;
      grid-auto-columns: max-content;
      gap: 5px;
      padding-bottom: 2px; /* prevent clipping of border on last row */
    }

    .example-chip {
      -webkit-appearance: none;
      appearance: none;
      background: transparent;
      border: 1.5px solid #e2e8f0;
      border-radius: 99px;
      padding: 3px 11px;
      font-size: 0.78rem;
      font-family: inherit;
      color: #64748b;
      cursor: pointer;
      transition: background 0.12s, border-color 0.12s, color 0.12s;
      white-space: nowrap;
      line-height: 1.5;
      max-width: 180px;
      overflow: hidden;
      text-overflow: ellipsis;
      display: block;
    }

    .example-chip:hover {
      background: #eef2ff;
      border-color: #4f46e5;
      color: #3730a3;
    }

    .record-btn {
      position: absolute;
      bottom: 10px;
      left: 10px;
      margin-top: 0;
      width: auto;
      padding: 5px 12px;
      font-size: 0.78rem;
      font-weight: 600;
      border-radius: 6px;
      opacity: 0.85;
      transition: opacity 0.15s, background 0.15s;
    }

    .record-btn:hover:not(:disabled) {
      opacity: 1;
      background: #4338ca;
    }

    .record-btn.recording {
      background: #dc2626;
      opacity: 1;
    }

    .record-btn.recording:hover:not(:disabled) {
      background: #b91c1c;
    }

    .record-status {
      font-size: 0.82rem;
      color: #64748b;
      margin-top: 6px;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>Geolocator</h1>
    <p class="subtitle">Paste a free-text field location description to get structured coordinates.</p>

    <div class="textarea-wrap">
      <textarea
        id="description"
        rows="6"
        placeholder="e.g. health clinic behind the main market, near the water tower, about 3km from Butembo town centre"
      ></textarea>
      <button class="record-btn" id="recordBtn" type="button">Record</button>
    </div>
    <span class="record-status" id="recordStatus"></span>

    <div class="examples-wrap">
      <div class="examples" id="examples"></div>
    </div>

    <button id="submitBtn" onclick="geolocate()" style="margin-top:14px">Geolocate</button>

    <div class="error-banner" id="errorBanner"></div>

    <div class="result-area" id="resultArea">
      <div class="location-block" id="locationBlock"></div>
      <div class="warnings" id="warningsBlock" style="display:none"></div>
      <details id="candidatesDetails">
        <summary>Candidates</summary>
        <div class="details-body" id="candidatesBody"></div>
      </details>
      <details id="extractionDetails">
        <summary>Extraction</summary>
        <div class="details-body"><pre id="extractionPre"></pre></div>
      </details>
      <div class="timing" id="timingNote"></div>
    </div>
  </div>

  <script>
    const EXAMPLES = [
      'health clinic behind the main market, near the water tower, about 3km from Butembo town centre',
      'we are at the UNHCR compound in Kakuma',
      'clinique près du marché central de Goma, côté nord',
      'school next to the mosque on the main road, Dolo Ado',
      'مخيم الزعتري، الأردن',
      'about 2km west of the Akagera park entrance',
    ];

    const examplesEl = document.getElementById('examples');
    EXAMPLES.forEach((text) => {
      const chip = document.createElement('button');
      chip.className = 'example-chip';
      chip.type = 'button';
      chip.textContent = text;
      chip.title = text;
      chip.addEventListener('click', () => {
        textarea.value = text;
        textarea.focus();
      });
      examplesEl.appendChild(chip);
    });

    const textarea = document.getElementById('description');

    // ── Voice recording ──────────────────────────────────────────
    const recordBtn    = document.getElementById('recordBtn');
    const recordStatus = document.getElementById('recordStatus');
    const submitBtn    = document.getElementById('submitBtn');

    if (typeof MediaRecorder === 'undefined') {
      recordBtn.style.display = 'none';
    } else {
      let mediaRecorder = null;
      let audioChunks   = [];

      recordBtn.addEventListener('click', async () => {
        if (mediaRecorder && mediaRecorder.state === 'recording') {
          mediaRecorder.stop();
          return;
        }

        let stream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
          recordStatus.textContent = 'Microphone access denied.';
          return;
        }

        audioChunks = [];
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : '';
        mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : {});

        mediaRecorder.ondataavailable = e => {
          if (e.data.size > 0) audioChunks.push(e.data);
        };

        mediaRecorder.onstop = async () => {
          stream.getTracks().forEach(t => t.stop());
          recordBtn.textContent = 'Record';
          recordBtn.classList.remove('recording');
          recordStatus.textContent = 'Processing\u2026';
          submitBtn.disabled = true;

          const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || 'audio/webm' });

          if (blob.size > 25 * 1024 * 1024) {
            recordStatus.textContent = 'Recording too large. Please try a shorter clip.';
            submitBtn.disabled = false;
            return;
          }

          const form = new FormData();
          form.append('audio', blob, 'audio.webm');

          try {
            const res  = await fetch('/transcribe', { method: 'POST', body: form });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error ?? res.status);

            textarea.value = data.transcription;
            recordStatus.textContent = 'Transcription complete. Review and submit \u2193';
          } catch (err) {
            recordStatus.textContent = 'Transcription error: ' + err.message;
          } finally {
            submitBtn.disabled = false;
          }
        };

        mediaRecorder.start();
        recordBtn.textContent = 'Stop';
        recordBtn.classList.add('recording');
        recordStatus.textContent = 'Recording\u2026';
        submitBtn.disabled = true;
      });
    }
    // ─────────────────────────────────────────────────────────────

    textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        geolocate();
      }
    });

    async function geolocate() {
      const description = textarea.value.trim();
      const btn = document.getElementById('submitBtn');
      const errorBanner = document.getElementById('errorBanner');
      const resultArea = document.getElementById('resultArea');

      errorBanner.style.display = 'none';
      resultArea.style.display = 'none';
      btn.disabled = true;
      btn.textContent = 'Processing\u2026';

      try {
        const res = await fetch('/geolocate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ description }),
        });

        const data = await res.json();

        if (!res.ok || data.error) {
          showError(data.error || 'Request failed with status ' + res.status);
          return;
        }

        renderResult(data);
      } catch (err) {
        showError(err.message || 'Network error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Geolocate';
      }
    }

    function showError(msg) {
      const el = document.getElementById('errorBanner');
      el.textContent = msg;
      el.style.display = 'block';
    }

    function renderResult(data) {
      const resultArea = document.getElementById('resultArea');
      const locationBlock = document.getElementById('locationBlock');

      // Location block
      const loc = data.location;
      const coordStr = loc ? loc.lat + ', ' + loc.lng : '—';
      const confClass = 'badge-' + (data.confidence || 'failed');

      locationBlock.innerHTML = loc
        ? \`<div class="location-address">\${escHtml(loc.formatted_address || '—')}</div>
           <span class="location-coords" title="Click to copy" onclick="copyCoords('\${coordStr}')">\${coordStr}</span>
           <div class="badges">
             <span class="badge \${escHtml(confClass)}">\${escHtml(data.confidence)}</span>
             <span class="badge badge-source">\${escHtml(data.source)}</span>
           </div>\`
        : \`<div class="location-address" style="color:#991b1b">No location found</div>
           <div class="badges">
             <span class="badge badge-failed">failed</span>
             <span class="badge badge-source">\${escHtml(data.source || 'failed')}</span>
           </div>\`;

      // Warnings
      const warningsBlock = document.getElementById('warningsBlock');
      if (data.warnings && data.warnings.length > 0) {
        warningsBlock.innerHTML = \`<div class="warnings-title">Warnings</div>
          <ul>\${data.warnings.map(w => '<li>' + escHtml(w) + '</li>').join('')}</ul>\`;
        warningsBlock.style.display = 'block';
      } else {
        warningsBlock.style.display = 'none';
      }

      // Candidates table
      const candidatesBody = document.getElementById('candidatesBody');
      if (data.candidates && data.candidates.length > 0) {
        candidatesBody.innerHTML = \`<table>
          <thead><tr><th>Name</th><th>Address</th><th>Lat</th><th>Lng</th></tr></thead>
          <tbody>\${data.candidates.map(c => \`<tr>
            <td>\${escHtml(c.name || '—')}</td>
            <td>\${escHtml(c.formatted_address || '—')}</td>
            <td>\${c.lat != null ? Number(c.lat.toFixed(6)) : '—'}</td>
            <td>\${c.lng != null ? Number(c.lng.toFixed(6)) : '—'}</td>
          </tr>\`).join('')}</tbody>
        </table>\`;
      } else {
        candidatesBody.textContent = 'No candidates returned.';
      }

      // Extraction JSON
      document.getElementById('extractionPre').textContent = JSON.stringify(data.extraction, null, 2);

      // Timing
      const totalMs = data.processing_ms?.total;
      document.getElementById('timingNote').textContent =
        totalMs != null ? 'Total processing time: ' + totalMs + ' ms' : '';

      resultArea.style.display = 'block';
    }

    function copyCoords(str) {
      navigator.clipboard.writeText(str).catch(() => {});
    }

    function escHtml(str) {
      if (str == null) return '';
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }
  </script>
</body>
</html>`;
}
