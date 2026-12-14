// Builds Show and installs it in your own Applications folder. Run: node package-mac.mjs
// It builds outside Documents because synced folders add hidden data that blocks signing.
import { packager } from "@electron/packager";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
const run = (c, a) => execFileSync(c, a, { stdio: "inherit" });
const out = mkdtempSync(join(tmpdir(), "show-build-"));
const [dir] = await packager({
  dir: ".", out, overwrite: true, platform: "darwin", arch: "arm64", asar: false, name: "Show", appBundleId: "local.show.app",
  extraResource: ["models"], icon: "brand/icon.icns",
  ignore: [/^\/(dist|test|models|web|brand)($|\/)/, /^\/(package-(mac|zip)\.mjs|INSTALL\.txt)$/, /onnxruntime-node\/bin\/napi-v\d+\/(linux|win32)/],
  extendInfo: { NSMicrophoneUsageDescription: "Show listens while you are recording, so it can write down what you say." }
});
const app = join(dir, "Show.app");
run("xattr", ["-cr", app]);
run("codesign", ["--force", "--deep", "--sign", "-", app]);
// A fixed identity, so macOS keeps the screen and microphone permissions between builds.
run("codesign", ["--force", "--sign", "-", "--identifier", "local.show.app", '-r=designated => identifier "local.show.app"', app]);
const apps = join(homedir(), "Applications"), dest = join(apps, "Show.app");
mkdirSync(apps, { recursive: true });
rmSync(dest, { recursive: true, force: true });
run("ditto", [app, dest]);
rmSync(out, { recursive: true, force: true });
console.log("Installed", dest);
