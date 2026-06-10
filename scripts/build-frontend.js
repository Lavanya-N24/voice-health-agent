import { build } from "esbuild";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

await build({
  entryPoints: [path.join(rootDir, "frontend", "vapi-client.js")],
  bundle: true,
  format: "iife",
  platform: "browser",
  target: ["es2020"],
  outfile: path.join(rootDir, "frontend", "vapi-client.bundle.js"),
  sourcemap: true,
  logLevel: "info",
});