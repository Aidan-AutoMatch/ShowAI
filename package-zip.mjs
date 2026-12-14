// Builds dist/Show-mac.zip to send to someone else. Run: node package-zip.mjs
// Same build as package-mac.mjs, but it leaves your installed copy alone.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
const src = readFileSync("package-mac.mjs", "utf8");
const a = src.indexOf("const apps = join(homedir()");
if (a < 0) throw new Error("package-mac.mjs changed; update package-zip.mjs");
const tail = `const pack = join(out, "Show");
mkdirSync(pack);
run("ditto", [app, join(pack, "Show.app")]);
run("cp", ["INSTALL.txt", pack]);
mkdirSync("dist", { recursive: true });
rmSync("dist/Show-mac.zip", { force: true });
run("ditto", ["-c", "-k", "--keepParent", pack, "dist/Show-mac.zip"]);
console.log("APP", join(pack, "Show.app"));
`;
writeFileSync(".zip-build.mjs", src.slice(0, a) + tail);
try { await import("./.zip-build.mjs"); } finally { rmSync(".zip-build.mjs", { force: true }); }
