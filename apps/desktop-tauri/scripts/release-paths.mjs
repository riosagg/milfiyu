import { homedir } from "node:os";
import { parse, resolve } from "node:path";

const repoRoot = resolve(import.meta.dirname, "../../..");
const separator = "\x1f";

function buildPaths(env) {
  const home = homedir();
  const paths = [
    [home, "/build/home"],
    [resolve(env.CARGO_HOME || resolve(home, ".cargo")), "/build/cargo"],
    [repoRoot, "/build/milfiyu"],
  ];
  if (env.CARGO_TARGET_DIR) paths.push([resolve(env.CARGO_TARGET_DIR), "/build/target"]);
  return paths.filter(([path]) => parse(path).root !== path);
}

// Keep spaces in the checkout and cache paths inside a single rustc argument.
export function releaseBuildEnv(env = process.env) {
  const existing = env.CARGO_ENCODED_RUSTFLAGS !== undefined
    ? env.CARGO_ENCODED_RUSTFLAGS.split(separator)
    : (env.RUSTFLAGS ?? env.CARGO_BUILD_RUSTFLAGS ?? "").split(" ");
  const flags = buildPaths(env).map(([from, to]) => `--remap-path-prefix=${from}=${to}`);
  return { ...env, CARGO_ENCODED_RUSTFLAGS: [...existing.filter(Boolean), ...flags].join(separator) };
}

// The separately built MSVC Core must run without a preinstalled VC++ Redistributable.
export function sidecarBuildEnv(target, env = process.env) {
  const build = releaseBuildEnv(env);
  if (target === "x86_64-pc-windows-msvc") {
    build.CARGO_ENCODED_RUSTFLAGS += separator + "-Ctarget-feature=+crt-static";
  }
  return build;
}

export function checkReleasePaths(bytes, env = process.env) {
  for (const [path] of buildPaths(env)) {
    for (const prefix of new Set([path, path.replaceAll("\\", "/")])) {
      if (bytes.includes(Buffer.from(prefix)) || bytes.includes(Buffer.from(prefix, "utf16le"))) {
        throw new Error("A local build path remains in the release executable. Do not distribute it.");
      }
    }
  }
}
