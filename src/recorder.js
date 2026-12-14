let rec = null;
const WIDTH = 1600, EVERY = 350;

const WORKLET = `registerProcessor("tap", class extends AudioWorkletProcessor { process(i) { if (i[0][0]) this.port.postMessage(i[0][0].slice()); return true; } })`;

async function listen(stream) {
  const ctx = new AudioContext({ sampleRate: 16000 }), bits = [];
  await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })));
  const tap = new AudioWorkletNode(ctx, "tap", { numberOfOutputs: 0, channelCount: 1, channelCountMode: "explicit" });
  const ear = { ctx, at: 0 };
  tap.port.onmessage = (e) => { ear.at ||= performance.now() - e.data.length / 16; bits.push(e.data); };
  ctx.createMediaStreamSource(stream).connect(tap);
  ear.all = () => { const a = new Float32Array(bits.reduce((n, b) => n + b.length, 0)); let o = 0; for (const b of bits) { a.set(b, o); o += b.length; } return a; };
  return ear;
}

window.begin = async ({ test }) => {
  let video, voice = null, ear = null;
  try { video = test ? fakeScreen() : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15, width: { max: 3840 }, height: { max: 2400 } }, audio: false }); }
  catch (e) { return { error: e.message || e.name }; }
  try { voice = test ? await fakeVoice() : await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); ear = await listen(voice); }
  catch (e) { console.log("no microphone:", e.message); }
  const r = rec = { video, voice, ear, t0: performance.now(), frames: [], p: { x: -1, y: -1 }, newest: null, busy: null, on: true };
  const reader = new MediaStreamTrackProcessor({ track: video.getVideoTracks()[0] }).readable.getReader();
  (async () => { while (r.on) { const { value, done } = await reader.read(); if (done) break; if (r.newest) r.newest.close(); r.newest = value; } reader.cancel().catch(() => {}); })();
  r.timer = setInterval(() => snap(r), EVERY);
  return { mic: !!ear };
};

// Keep a picture of the window under the mouse, only when it or the pointer has changed.
async function snap(r) {
  if (r.busy || !(r.newest || r.canvas)) return;
  return (r.busy = (async () => {
    if (r.newest) {
      const f = r.newest; r.newest = null;
      const w = f.displayWidth, h = f.displayHeight;
      if (!r.canvas || r.canvas.width !== w || r.canvas.height !== h) r.canvas = new OffscreenCanvas(w, h);
      r.canvas.getContext("2d").drawImage(f, 0, 0, w, h); f.close();
    }
    const t = (performance.now() - r.t0) / 1000, W = r.canvas.width, H = r.canvas.height, v = r.p.win || { id: 0, x: 0, y: 0, w: 1, h: 1 };
    const c = { x: Math.round(v.x * W), y: Math.round(v.y * H), w: Math.max(1, Math.round(v.w * W)), h: Math.max(1, Math.round(v.h * H)) };
    const p = { x: (r.p.x - v.x) / v.w, y: (r.p.y - v.y) / v.h }, th = thumb(r.canvas, c), prev = r.frames[r.frames.length - 1];
    if (prev && prev.win === v.id && diff(prev.thumb, th) < 0.004 && Math.hypot(prev.p.x - p.x, prev.p.y - p.y) < 0.03) return;
    const s = Math.min(1, WIDTH / c.w), o = new OffscreenCanvas(Math.round(c.w * s), Math.round(c.h * s));
    o.getContext("2d").drawImage(r.canvas, c.x, c.y, c.w, c.h, 0, 0, o.width, o.height);
    r.frames.push({ t, p, win: v.id, thumb: th, blob: await o.convertToBlob({ type: "image/jpeg", quality: 0.92 }) });
  })().finally(() => { r.busy = null; }));
}
function end(r) {
  r.on = false; clearInterval(r.timer);
  for (const s of [r.video, r.voice]) if (s) s.getTracks().forEach((t) => t.stop());
  if (r.newest) { r.newest.close(); r.newest = null; }
  if (r.ear) r.ear.ctx.close();
  rec = null;
}

show.onPoint((p) => { if (rec) rec.p = p; });
show.onCancel(() => rec && end(rec));
show.onFinish(async () => {
  const r = rec; if (!r) return;
  try {
    await r.busy; await snap(r);
    const audio = r.ear ? r.ear.all() : null; end(r);
    if (!r.frames.length) throw new Error("no picture came through from your screen");
    const heard = audio ? await show.transcribe(audio) : { parts: [] };
    const late = r.ear?.at ? (r.ear.at - r.t0) / 1000 : 0, parts = (heard.parts || []).map((p) => ({ ...p, start: p.start + late, end: p.end + late }));
    const frames = pick(r.frames, parts), blob = await sheet(frames, parts);
    show.done({ png: new Uint8Array(await blob.arrayBuffer()), words: parts.map((p) => p.text).join(" "), times: frames.map((f) => [+f.t.toFixed(1), f.win]), parts, speechError: heard.error });
  } catch (e) { if (rec) end(r); show.done({ error: e.message || String(e) }); }
});

/* ---------- self test ---------- */
function fakeScreen() {
  const c = document.createElement("canvas"); c.width = 1920; c.height = 1200; const x = c.getContext("2d"), t0 = performance.now();
  const sky = ["#e6401b", "#b9529c", "#1c7384"], name = ["Scene one: sunset", "Scene two: violet", "Scene three: night"];
  setInterval(() => {
    const i = Math.min(2, Math.floor((performance.now() - t0) / 2900));
    x.fillStyle = sky[i]; x.fillRect(0, 0, 1920, 1200); x.fillStyle = "#12030c"; x.fillRect(0, 700, 1920, 500);
    x.fillStyle = "#fff"; x.fillRect(760 + i * 60, 260, 400, 540); x.font = "64px sans-serif"; x.fillText(name[i], 90, 150); x.font = "22px sans-serif"; x.fillText("Small settings text: Domain Registration > Register Domains", 90, 1100);
  }, 60);
  return c.captureStream(15);
}
async function fakeVoice() {
  const ctx = new AudioContext({ sampleRate: 16000 }), v = window.testVoice, b = ctx.createBuffer(1, v.length, 16000), d = b.getChannelData(0);
  for (let i = 0; i < v.length; i++) d[i] = v[i] / 32768;
  const s = ctx.createBufferSource(), o = ctx.createMediaStreamDestination(); s.buffer = b; s.connect(o); s.start(ctx.currentTime + 0.3); return o.stream;
}
