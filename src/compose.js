// Choosing key frames and laying them out with the words. No app code in here, so it is easy to test.
const TW = 32, TH = 18;
function thumb(source, r = { x: 0, y: 0, w: source.width, h: source.height }) {
  const c = new OffscreenCanvas(TW, TH), x = c.getContext("2d", { willReadFrequently: true });
  x.drawImage(source, r.x, r.y, r.w, r.h, 0, 0, TW, TH);
  const d = x.getImageData(0, 0, TW, TH).data, g = new Float32Array(TW * TH * 3);
  for (let i = 0, j = 0; i < d.length; i += 4) { g[j++] = d[i] / 255; g[j++] = d[i + 1] / 255; g[j++] = d[i + 2] / 255; }
  return g;
}
function diff(a, b) { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; }

// Start from the opening frame, then keep adding whichever frame is most different from those already chosen.
// Frames shown while you were talking come first.
function nearest(frames, t) { return frames.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)); }
function pick(all, parts = [], max = 6) {
  if (!all.length) return [];
  // Ignore windows the mouse only passed over on its way somewhere else.
  const last = all[all.length - 1].t + 0.35, time = new Map();
  all.forEach((f, i) => time.set(f.win, (time.get(f.win) || 0) + ((all[i + 1]?.t ?? last) - f.t)));
  const span = last - all[0].t, kept = all.filter((f) => time.get(f.win) >= span * 0.15), frames = kept.length ? kept : all;
  const end = frames[frames.length - 1].t || 1, chosen = [];
  const far = (a, b) => diff(a.thumb, b.thumb) * 4 + Math.hypot(a.p.x - b.p.x, a.p.y - b.p.y) * 0.5 + Math.abs(a.t - b.t) / end * 0.15;
  for (const p of [...parts].sort((a, b) => b.text.length - a.text.length)) {
    const f = nearest(frames, (p.start + p.end) / 2);
    if (chosen.length < max - 1 && !chosen.includes(f) && chosen.every((c) => far(f, c) > 0.12)) chosen.push(f);
  }
  if (!chosen.length) chosen.push(frames[0]);
  while (chosen.length < max) {
    let best = null, score = 0.22;
    for (const f of frames) { if (chosen.includes(f)) continue; const s = Math.min(...chosen.map((c) => far(f, c))); if (s > score) { score = s; best = f; } }
    if (!best) break;
    chosen.push(best);
  }
  return chosen.sort((a, b) => a.t - b.t);
}

// Each phrase goes under the frame closest to the moment it was said.
function assign(times, parts) {
  const out = times.map(() => []);
  for (const p of parts) {
    const mid = (p.start + p.end) / 2; let k = 0;
    times.forEach((t, i) => { if (Math.abs(t - mid) < Math.abs(times[k] - mid)) k = i; });
    out[k].push(p.text);
  }
  return out.map((a) => a.join(" "));
}
function wrap(x, text, w) {
  const lines = []; let line = "";
  for (const word of text.split(/\s+/)) { const n = line ? line + " " + word : word; if (x.measureText(n).width > w && line) { lines.push(line); line = word; } else line = n; }
  if (line) lines.push(line);
  return lines;
}
const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;

async function sheet(frames, parts) {
  const bmps = await Promise.all(frames.map((f) => createImageBitmap(f.blob)));
  const cols = frames.length === 1 ? 1 : 2, cw = cols === 1 ? 1600 : 1000, gap = 24;
  // Windows can be any shape, so fit each one inside its column.
  const fit = bmps.map((b) => { const s = Math.min(cw / b.width, (cols === 1 ? 1500 : 1000) / b.height, 1.6); return [Math.round(b.width * s), Math.round(b.height * s)]; });
  const W = cols * cw + gap * (cols + 1), words = assign(frames.map((f) => f.t), parts);
  const probe = new OffscreenCanvas(10, 10).getContext("2d"); const font = "500 28px system-ui, sans-serif"; probe.font = font;
  const text = words.map((s) => (s ? wrap(probe, `“${s}”`, cw - 110) : []));
  const rows = [], tall = []; for (let i = 0; i < frames.length; i += cols) { tall.push(Math.max(...fit.slice(i, i + cols).map((f) => f[1]))); rows.push(Math.max(44, ...text.slice(i, i + cols).map((l) => l.length * 38 + 16))); }
  const head = 64, H = head + rows.reduce((a, r, i) => a + r + tall[i] + gap, 0) + 8;
  const c = new OffscreenCanvas(W, H), x = c.getContext("2d");
  x.fillStyle = "#fff"; x.fillRect(0, 0, W, H); x.textBaseline = "top"; x.fillStyle = "#1b1b18"; x.font = "600 26px system-ui, sans-serif";
  x.fillText(frames.length > 1 ? "What I was looking at, left to right, then down. Orange marks where I pointed. Quotes are what I said." : "What I was looking at. Orange marks where I pointed. Quotes are what I said.", gap, 20);
  let y = head;
  frames.forEach((f, i) => {
    const col = i % cols, [fw, fh] = fit[i], ch = tall[Math.floor(i / cols)], X = gap + col * (cw + gap);
    x.drawImage(bmps[i], X, y, fw, fh); x.strokeStyle = "#c9c7bd"; x.lineWidth = 2; x.strokeRect(X, y, fw, fh);
    if (f.p.x >= 0 && f.p.x <= 1 && f.p.y >= 0 && f.p.y <= 1) {
      x.save(); x.beginPath(); x.rect(X, y, fw, fh); x.clip();
      for (const [lw, s] of [[9, "#fff"], [5, "#ff5a00"]]) { x.beginPath(); x.arc(X + f.p.x * fw, y + f.p.y * fh, 26, 0, 7); x.lineWidth = lw; x.strokeStyle = s; x.stroke(); }
      x.restore();
    }
    x.fillStyle = "#6b6a61"; x.font = "500 24px ui-monospace, Menlo, monospace"; x.fillText(clock(f.t), X + 4, y + ch + 13);
    x.fillStyle = "#1b1b18"; x.font = font; text[i].forEach((l, k) => x.fillText(l, X + 92, y + ch + 10 + k * 38));
    if (col === cols - 1 || i === frames.length - 1) y += ch + rows[Math.floor(i / cols)] + gap;
  });
  return c.convertToBlob({ type: "image/png" });
}
