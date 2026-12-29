import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkReleasePaths, releaseBuildEnv } from "./release-paths.mjs";

const args = process.argv.slice(2);
const cli = fileURLToPath(import.meta.resolve("@tauri-apps/cli/tauri.js"));
const env = releaseBuildEnv();
execFileSync(process.execPath, [cli, "build", ...args], { env, stdio: "inherit" });

if (!args.includes("--debug") && !args.includes("-d")) {
  const metadata = JSON.parse(execFileSync("cargo", [
    "metadata", "--locked", "--format-version", "1", "--no-deps",
    "--manifest-path", "src-tauri/Cargo.toml",
  ], { env, encoding: "utf8" }));
  const index = args.findIndex(arg => arg === "--target" || arg === "-t");
  const target = index >= 0 ? args[index + 1] : args.find(arg => arg.startsWith("--target="))?.slice(9);
  const filename = process.platform === "win32" ? "milfiyu-desktop.exe" : "milfiyu-desktop";
  checkReleasePaths(readFileSync(resolve(metadata.target_directory, target ?? "", "release", filename)));
}
