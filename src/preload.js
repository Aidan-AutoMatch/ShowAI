const { contextBridge, ipcRenderer } = require("electron");
const on = (c) => (f) => ipcRenderer.on(c, (_e, v) => f(v));
contextBridge.exposeInMainWorld("show", {
  onState: on("state"), onPoint: on("point"), onFinish: on("finish"), onCancel: on("cancel"),
  transcribe: (a) => ipcRenderer.invoke("transcribe", a),
  done: (r) => ipcRenderer.send("done", r), act: (w) => ipcRenderer.send("act", w), drag: (n) => ipcRenderer.send("drag", n),
  recent: (w, n) => ipcRenderer.send("recent", w, n)
});
