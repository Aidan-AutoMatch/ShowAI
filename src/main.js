const { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut, desktopCapturer, session, screen, clipboard, ClipboardItem, ipcMain, shell, systemPreferences, utilityProcess } = require("electron");
const fs = require("fs"), path = require("path"), { spawn } = require("child_process");

const TEST = process.argv.includes("--selftest"), MAC = process.platform === "darwin";
const KEYS = MAC ? "Control+S" : "Alt+S", KEYS_LABEL = MAC ? "Control S" : "Alt S", PASTE = MAC ? "⌘V" : "Ctrl+V";
const TESTDIR = process.env.SHOW_TEST_DIR || path.join(__dirname, "..", "test");
const MAX_SECONDS = 60, KEEP = 20;
let home, recorder, trail, pill, tray, speech, ticker, limit;
let state = "idle"; // idle > starting > recording > working > idle
let display = null, startedAt = 0, last = null, note = "", job = 0;
const waiting = new Map();

if (!TEST && !app.requestSingleInstanceLock()) app.quit();
app.on("second-instance", () => openHome());
app.on("window-all-closed", () => {});
app.on("activate", () => openHome());
app.on("will-quit", () => unwatch());
app.on("will-quit", () => globalShortcut.unregisterAll());

const page = (f) => path.join(__dirname, f);
const prefs = (extra) => ({ preload: page("preload.js"), contextIsolation: true, sandbox: true, ...extra });
const shots = () => path.join(app.getPath("userData"), "shots");
const models = () => app.isPackaged ? path.join(process.resourcesPath, "models") : path.join(__dirname, "..", "models");

/* ---------- recent captures ---------- */
const thumbs = new Map();
const saved = () => { try { return fs.readdirSync(shots()).filter((f) => f.endsWith(".png")).sort().reverse(); } catch { return []; } };
const recent = () => saved().map((name) => {
  if (!thumbs.has(name)) thumbs.set(name, nativeImage.createFromPath(path.join(shots(), name)).resize({ width: 192 }).toDataURL());
  return { name, thumb: thumbs.get(name) };
});
// The window only sends a name back, and only names that are really in the folder are used.
const shot = (name) => saved().includes(name) ? path.join(shots(), name) : null;

/* ---------- windows ---------- */
function openHome() {
  if (home && !home.isDestroyed()) { home.show(); push(); return; }
  home = new BrowserWindow({ width: 440, height: 640, resizable: false, maximizable: false, fullscreenable: false, show: false, title: "Show", backgroundColor: "#f4f3ee", titleBarStyle: "hiddenInset", webPreferences: prefs() });
  home.loadFile(page("home.html"));
  home.once("ready-to-show", () => { home.show(); push(); });
}
function floating(file, b, focus) {
  const w = new BrowserWindow({ ...b, frame: false, transparent: true, hasShadow: false, resizable: false, movable: false, focusable: focus, skipTaskbar: true, show: false, webPreferences: prefs({ backgroundThrottling: false }) });
  w.setAlwaysOnTop(true, "screen-saver");
  w.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  w.setIgnoreMouseEvents(true);
  w.loadFile(page(file));
  w.once("ready-to-show", () => !w.isDestroyed() && w.showInactive());
  return w;
}
function shut(w) { if (w && !w.isDestroyed()) w.destroy(); }
function tell(text, ms) {
  if (!pill || pill.isDestroyed()) return;
  pill.webContents.send("state", text); const p = pill;
  if (ms) setTimeout(() => shut(p), ms);
}

function push() {
  if (!home || home.isDestroyed()) return;
  home.webContents.send("state", {
    state, note, keys: KEYS_LABEL, paste: PASTE,
    screen: MAC ? systemPreferences.getMediaAccessStatus("screen") : "granted",
    mic: systemPreferences.getMediaAccessStatus ? systemPreferences.getMediaAccessStatus("microphone") : "granted",
    last: last && { image: last.preview, words: last.words },
    recent: recent()
  });
}
function set(s, n) { state = s; if (n !== undefined) note = n; menu(); push(); }
function menu() {
  if (!tray) return;
  tray.setTitle({ idle: "", starting: "…", recording: "●", working: "…" }[state]);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: state === "recording" ? "Stop and copy" : "Start showing", accelerator: KEYS, registerAccelerator: false, enabled: state === "idle" || state === "recording", click: toggle },
    { label: "Cancel recording", visible: state === "recording", click: () => { stopTimers(); shut(pill); recorder.webContents.send("cancel"); set("idle", "Cancelled. Nothing was saved."); } },
    { type: "separator" }, { label: "Open Show", click: openHome }, { label: "Quit", role: "quit" }
  ]));
}

/* ---------- which window is under the mouse ---------- */
let watcher = null, windows = [];
function watch() {
  windows = [];
  if (!MAC || TEST) return; // elsewhere the whole screen is used
  watcher = spawn("/usr/bin/osascript", ["-l", "JavaScript", page("windows.jxa")], { stdio: ["ignore", "pipe", "ignore"] });
  let rest = ""; watcher.on("error", () => {});
  watcher.stdout.on("data", (d) => { const l = (rest + d).split("\n"); rest = l.pop(); if (l.length) try { windows = JSON.parse(l[l.length - 1]); } catch {} });
}
function unwatch() { if (watcher) watcher.kill(); watcher = null; }
function under(c, b) {
  const w = windows.find(([, x, y, ww, h]) => c.x >= x && c.x < x + ww && c.y >= y && c.y < y + h);
  if (!w) return null;
  const x = Math.max(w[1], b.x), y = Math.max(w[2], b.y), r = Math.min(w[1] + w[3], b.x + b.width), e = Math.min(w[2] + w[4], b.y + b.height);
  return { id: w[0], x: (x - b.x) / b.width, y: (y - b.y) / b.height, w: (r - x) / b.width, h: (e - y) / b.height };
}

/* ---------- recording ---------- */
function toggle() { if (state === "idle") start(); else if (state === "recording") stop(); }

async function start() {
  set("starting", "");
  if (MAC && !TEST) {
    if (systemPreferences.getMediaAccessStatus("microphone") === "not-determined") await systemPreferences.askForMediaAccess("microphone");
  }
  display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (home && !home.isDestroyed()) home.hide();
  watch();
  // The "true" counts as a click, which screen capture requires.
  const r = await recorder.webContents.executeJavaScript(`window.begin(${JSON.stringify({ test: TEST })})`, true).catch((e) => ({ error: String(e) }));
  if (r.error) { unwatch(); set("idle", "Show couldn't see your screen. Allow screen recording below, then quit and reopen Show."); openHome(); return; }
  startedAt = Date.now(); shut(pill);
  trail = floating("trail.html", display.bounds, false);
  const a = display.workArea;
  pill = floating("pill.html", { width: 250, height: 44, x: Math.round(a.x + a.width / 2 - 125), y: a.y + a.height - 64 }, false);
  pill.setContentProtection(true);
  ticker = setInterval(() => {
    const b = display.bounds, c = TEST ? testPoint(b) : screen.getCursorScreenPoint(), p = { win: under(c, b), x: (c.x - b.x) / b.width, y: (c.y - b.y) / b.height, t: (Date.now() - startedAt) / 1000 };
    if (trail && !trail.isDestroyed()) trail.webContents.send("point", p);
    recorder.webContents.send("point", p);
  }, 16);
  limit = setTimeout(() => state === "recording" && stop(), MAX_SECONDS * 1000);
  set("recording", r.mic ? "" : "No microphone, so only your screen was saved.");
}
function stopTimers() { unwatch(); clearInterval(ticker); clearTimeout(limit); shut(trail); }
let stoppedAt = 0;
function stop() { stoppedAt = Date.now(); stopTimers(); tell("Putting it together…"); set("working"); recorder.webContents.send("finish"); }

/* ---------- speech ---------- */
function startSpeech() {
  speech = utilityProcess.fork(page("speech.js"), [models()]);
  speech.on("message", (m) => { const f = waiting.get(m.id); waiting.delete(m.id); if (f) f(m); });
  speech.on("exit", () => { for (const f of waiting.values()) f({ error: "Speech stopped" }); waiting.clear(); speech = null; });
}
function hear(msg) {
  if (!speech) startSpeech();
  return new Promise((res) => { const id = ++job; waiting.set(id, res); speech.postMessage({ id, ...msg }); });
}

ipcMain.handle("transcribe", async (_e, audio) => hear({ audio }));
const copyImage = (png) => clipboard.write([new ClipboardItem({ "image/png": new Blob([png], { type: "image/png" }) })]);
ipcMain.on("done", (_e, r) => finish(r).catch((e) => {
  console.log("FAIL", e); if (TEST) return app.exit(1);
  shut(pill); set("idle", "Show couldn't finish that one: " + e.message); openHome();
}));
async function finish(r) {
  if (r.error) { shut(pill); set("idle", "That recording didn't work: " + r.error); openHome(); if (TEST) { console.log("FAIL", r.error); app.exit(1); } return; }
  const png = Buffer.from(r.png), img = nativeImage.createFromBuffer(png);
  fs.mkdirSync(shots(), { recursive: true });
  const file = path.join(shots(), new Date().toISOString().replace(/[:.]/g, "-") + ".png");
  fs.writeFileSync(file, png);
  fs.readdirSync(shots()).filter((f) => f.endsWith(".png")).sort().slice(0, -KEEP).forEach((f) => fs.unlinkSync(path.join(shots(), f)));
  last = { file, words: r.words, preview: img.resize({ width: 760 }).toDataURL() };
  const before = TEST && await clipboard.read();
  await copyImage(png);
  if (TEST) return finishTest(r, png, before);
  const warn = r.speechError ? "Your screen was copied, but the words couldn't be written down." : note;
  set("idle", warn);
  // Stay out of the way so the next thing you do can be pasting.
  tell(r.speechError ? `Copied without words. ${PASTE} to paste` : `Copied. ${PASTE} to paste`, 3500);
}
const act = async (what) => {
  if (what === "toggle") toggle();
  if (what === "copy-image" && last) await copyImage(fs.readFileSync(last.file));
  if (what === "copy-words" && last) await clipboard.writeText(last.words);
  if (what === "reveal" && last) shell.showItemInFolder(last.file);
  if (what === "screen-settings") shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
  if (what === "mic-settings") shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone");
};
ipcMain.on("act", (_e, what) => act(what).catch((e) => set("idle", "That didn't work: " + e.message)));
ipcMain.on("drag", (e, name) => {
  const file = name ? shot(name) : last?.file;
  if (file) e.sender.startDrag({ file, icon: nativeImage.createFromPath(file).resize({ width: 120 }) });
});
ipcMain.on("recent", (_e, what, name) => (async () => {
  const file = shot(name); if (!file) return;
  if (what === "copy") await copyImage(fs.readFileSync(file));
  if (what === "delete") {
    await shell.trashItem(file); // to the Trash, so a slip can be undone
    thumbs.delete(name); if (last?.file === file) last = null;
    push();
  }
})().catch((e) => set("idle", "That didn't work: " + e.message)));

/* ---------- start ---------- */
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((wc, p, cb) => cb(wc === recorder?.webContents && (p === "media" || p === "display-capture")));
  session.defaultSession.setDisplayMediaRequestHandler(async (_r, cb) => {
    try {
      const all = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 0, height: 0 } });
      cb({ video: all.find((s) => s.display_id === String(display.id)) || all[0] });
    } catch { cb({}); }
  });
  recorder = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: prefs({ backgroundThrottling: false, autoplayPolicy: "no-user-gesture-required" }) });
  if (TEST) recorder.webContents.on("console-message", (e) => console.log("[recorder]", e.message));
  await recorder.loadFile(page("recorder.html"));
  startSpeech();
  if (TEST) return runTest();
  hear({ warm: true });
  tray = new Tray(page("trayTemplate.png")); tray.setToolTip("Show");
  const ok = globalShortcut.register(KEYS, toggle);
  console.log("shortcut", KEYS, ok ? "ready" : "taken");
  set("idle", ok ? "" : `Another app is already using ${KEYS_LABEL}. Use the Show menu at the top of your screen instead.`);
  openHome();
});

/* ---------- self test: fake screen and voice through the real pipeline ---------- */
// Mouse starts in a left-hand window for a moment, then stays in a right-hand one.
function testPoint(b) {
  windows = [[7, b.x, b.y, b.width * 0.35, b.height], [8, b.x + b.width * 0.35, b.y, b.width * 0.5, b.height * 0.8]];
  const t = (Date.now() - startedAt) / 1000; return t < 0.8 ? { x: b.x + b.width * 0.1, y: b.y + b.height * 0.5 } : { x: b.x + b.width * (0.5 + 0.1 * Math.cos(t * 2)), y: b.y + b.height * (0.4 + 0.15 * Math.sin(t * 2)) };
}
async function runTest() {
  const b = fs.readFileSync(path.join(TESTDIR, "voice.wav")), at = b.indexOf("data") + 8;
  await recorder.webContents.executeJavaScript(`window.testVoice = new Int16Array(Uint8Array.from(atob("${b.subarray(at).toString("base64")}"), c => c.charCodeAt(0)).buffer); 0`);
  await hear({ warm: true });
  await start();
  if (state !== "recording") { console.log("FAIL could not start:", note); return app.exit(1); }
  setTimeout(stop, 8500);
}
async function finishTest(r, png, before) {
  const size = async () => { const i = (await clipboard.read()).find((c) => c.types.includes("image/png")); return i ? nativeImage.createFromBuffer(Buffer.from(await (await i.getType("image/png")).arrayBuffer())).getSize() : null; };
  const want = nativeImage.createFromBuffer(png).getSize(), same = (s) => !!s && s.width === want.width && s.height === want.height;
  const auto = same(await size());
  await act("copy-words"); const words = (await clipboard.readText()) === r.words;
  await act("copy-image"); const again = same(await size());
  console.log("clipboard", JSON.stringify({ auto, words, again, size: want }));
  // Put back whatever was on the clipboard before the test.
  const keep = {}; for (const i of before) for (const t of i.types) if (t === "text/plain" || t === "image/png") keep[t] = await i.getType(t);
  if (Object.keys(keep).length) await clipboard.write([new ClipboardItem(keep)]); else clipboard.clear();
  if (!auto || !words || !again) { console.log("FAIL clipboard"); return app.exit(1); }
  const out = TESTDIR;
  fs.writeFileSync(path.join(out, "result.png"), png);
  console.log(JSON.stringify({ frames: r.times, parts: r.parts, words: r.words, speechError: r.speechError, waitSeconds: (Date.now() - stoppedAt) / 1000, kb: png.length >> 10 }, null, 1));
  tell(`Copied. ${PASTE} to paste`); set("idle", ""); openHome();
  setTimeout(async () => { fs.writeFileSync(path.join(out, "pill.png"), (await pill.webContents.capturePage()).toPNG()); fs.writeFileSync(path.join(out, "home.png"), (await home.webContents.capturePage()).toPNG()); app.exit(0); }, 1500);
}
