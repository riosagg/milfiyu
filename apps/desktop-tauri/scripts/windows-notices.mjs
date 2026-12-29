import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const app = resolve(import.meta.dirname, "..");
const repo = resolve(app, "../..");
const target = "x86_64-pc-windows-msvc";
const readJson = file => JSON.parse(readFileSync(file, "utf8"));

// The upstream repositories include these texts at the source revisions
// recorded in the crates. The published archives omit them.
const upstream = new Map([
  ["alloc-stdlib@0.3.0", "alloc-stdlib-0.3.0.txt"],
  ["webview2-com@0.39.1", "webview2-com-0.39.1.txt"],
  ["webview2-com-sys@0.39.1", "webview2-com-0.39.1.txt"],
]);

function rustRuntime(folder, features) {
  const cargo = (command, ...args) => execFileSync("cargo", [
    command, "--locked", ...features, ...args,
  ], { cwd: folder, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  const tree = cargo("tree", "--target", target, "--prefix", "none",
    "--edges", "normal,no-proc-macro", "--format", "{p}");
  const packages = JSON.parse(cargo("metadata", "--format-version", "1",
    "--filter-platform", target)).packages;
  const registry = new Map(packages.filter(pkg => pkg.source === "registry+https://github.com/rust-lang/crates.io-index")
    .map(pkg => [`${pkg.name} v${pkg.version}`, pkg]));
  // The first row is our application. All other normal runtime dependencies
  // must resolve to a known package before using their attribution files.
  return tree.trim().split(/\r?\n/).slice(1).map(line => {
    const pkg = registry.get(line.replace(/ \(\*\)$/, ""));
    if (!pkg) throw new Error("Unrecognized Windows runtime dependency. Review its license.");
    return pkg;
  });
}

export function writeWindowsNotices() {
  const texts = new Map();
  const components = new Map();
  function add(pkg, folder, url) {
    const id = `${pkg.name}@${pkg.version}`;
    if (components.has(id)) return;
    const files = readdirSync(folder, { withFileTypes: true })
      .filter(entry => entry.isFile() && /^(licen[cs]e|copying|copyright|notice)([.-]|$)/i.test(entry.name))
      .map(entry => resolve(folder, entry.name)).sort();
    if (!files.length && upstream.has(id)) files.push(resolve(repo, "licenses/upstream", upstream.get(id)));
    if (!pkg.license || !files.length) throw new Error(`Missing attribution for ${id}`);
    const notices = files.map(file => {
      const body = readFileSync(file, "utf8").replaceAll("\r\n", "\n").trim();
      if (!body || body.includes("\uFFFD")) throw new Error(`Invalid license text for ${id}`);
      if (!texts.has(body)) texts.set(body, texts.size + 1);
      return `[${texts.get(body)}]`;
    });
    components.set(id, `${id}  ${pkg.license}  ${notices.join(" ")}\n${url}`);
  }

  for (const [path, pkg] of Object.entries(readJson(resolve(app, "package-lock.json")).packages)) {
    if (!path || pkg.dev) continue;
    const folder = resolve(app, path);
    const installed = readJson(resolve(folder, "package.json"));
    if (installed.version !== pkg.version) throw new Error("Run npm ci before preparing Windows notices.");
    add(installed, folder, pkg.resolved);
  }
  for (const pkg of [
    ...rustRuntime(resolve(repo, "core"), []),
    ...rustRuntime(resolve(app, "src-tauri"), ["--features", "tauri/custom-protocol"]),
  ]) {
    add(pkg, dirname(pkg.manifest_path), `https://crates.io/api/v1/crates/${pkg.name}/${pkg.version}/download`);
  }

  const file = resolve(app, "src-tauri/resources/generated/licenses/LICENSES/Windows-runtime.txt");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, [
    "MILFIYU Windows x64 runtime dependencies",
    "Each entry links to its package source. Numbers refer to the license texts below.",
    ...Array.from(components.values()).sort(),
    ...Array.from(texts, ([body, number]) => `[${number}]\n${body}`),
  ].join("\n\n") + "\n");
  console.log(`Prepared Windows notices for ${components.size} runtime packages.`);
}
