// Speech to text, on this computer. Runs as a separate process so the app never freezes.
// In:  { id, audio: Float32Array (16 kHz mono) }   Out: { id, parts: [{ start, end, text }] } or { id, error }
const path = require("path");
const MODEL = "onnx-community/whisper-large-v3-turbo_timestamped";
let ready = null;

function load(dir) {
  return (ready ||= (async () => {
    const { pipeline, env } = await import("@huggingface/transformers");
    env.cacheDir = dir;
    const asr = await pipeline("automatic-speech-recognition", MODEL, { dtype: { encoder_model: "q4f16", decoder_model_merged: "q4" }, device: "webgpu" });
    await asr(new Float32Array(16000), { language: "en" }); // the first run is slow, so get it out of the way
    return asr;
  })().catch((e) => { ready = null; throw e; }));
}

// Whisper invents phrases when nobody is talking, so skip audio that is close to silent.
function hasVoice(audio) {
  const n = 1600; let loud = 0;
  for (let i = 0; i + n <= audio.length; i += n) {
    let s = 0; for (let j = i; j < i + n; j++) s += audio[j] * audio[j];
    if (Math.sqrt(s / n) > 0.006) loud++;
  }
  return loud >= 3;
}

// Word times can be wrong now and then, so keep them in order and inside the recording.
// A phrase ends at punctuation, at a pause, before a joining word, or when it gets long.
function phrases(words, total) {
  const out = []; let cur = null, at = 0;
  for (const w of words) {
    const text = w.text.trim(); if (!text) continue;
    const start = Math.min(total, Math.max(at, w.timestamp[0] ?? at)), end = Math.min(total, Math.max(start, w.timestamp[1] ?? start)); at = start;
    const join = /^(and|but|so|then|because|also|now)$/i.test(text);
    if (cur && (start - cur.end > 0.45 || /[.!?]$/.test(cur.text) || (/,$/.test(cur.text) && cur.n >= 3) || (join && cur.n >= 4) || cur.n >= 12)) { out.push(cur); cur = null; }
    if (cur) { cur.text += w.text.startsWith(" ") ? " " + text : text; cur.end = end; cur.n++; } else cur = { start, end, text, n: 1 };
  }
  if (cur) out.push(cur);
  return out.map(({ start, end, text }) => ({ start, end, text })).filter((p) => /[\p{L}\p{N}]/u.test(p.text) && !/^[\[(].*[\])]$/.test(p.text));
}

async function transcribe(audio, dir) {
  if (!hasVoice(audio)) return [];
  const asr = await load(dir);
  const out = await asr(audio, { return_timestamps: "word", chunk_length_s: 30, stride_length_s: 5, language: "en" });
  const parts = phrases(out.chunks || [], audio.length / 16000);
  // With background noise and no speech, it tends to answer with one of these stock phrases.
  const all = parts.map((p) => p.text).join(" ").toLowerCase().replace(/[^a-z ]/g, "").trim();
  return /^((thank you( very much| so much)?|thanks for watching|thank you for watching|you|bye|okay|so) ?)+$/.test(all) ? [] : parts;
}

module.exports = { transcribe, phrases, load, hasVoice };

if (process.parentPort) {
  const dir = process.argv[2] || path.join(__dirname, "..", "models");
  process.parentPort.on("message", async ({ data }) => {
    try {
      if (data.warm) { await load(dir); process.parentPort.postMessage({ id: data.id, parts: [] }); return; }
      process.parentPort.postMessage({ id: data.id, parts: await transcribe(data.audio, dir) });
    } catch (e) { process.parentPort.postMessage({ id: data.id, error: String(e && e.message || e) }); }
  });
}
