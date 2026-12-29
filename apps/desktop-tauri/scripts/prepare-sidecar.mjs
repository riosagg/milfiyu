import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { checkReleasePaths, sidecarBuildEnv } from "./release-paths.mjs";
import { writeWindowsNotices } from "./windows-notices.mjs";

const SUPPORTED_TARGETS = new Map([
  [
    "x86_64-pc-windows-msvc",
    {
      destinationName: "core-server-x86_64-pc-windows-msvc.exe",
      portableDestinationName: "core-server.exe",
    },
  ],
  [
    "aarch64-apple-darwin",
    {
      destinationName: "core-server-aarch64-apple-darwin",
    },
  ],
  [
    "x86_64-apple-darwin",
    {
      destinationName: "core-server-x86_64-apple-darwin",
    },
  ],
]);

const appRoot = resolve(import.meta.dirname, "..");
const repoRoot = resolve(appRoot, "..", "..");
const generatedResourceCopies = [
  {
    source: resolve(repoRoot, "NOTICE"),
    target: resolve(appRoot, "src-tauri", "resources", "generated", "NOTICE.txt"),
  },
  {
    source: resolve(repoRoot, "licenses", "THIRD_PARTY_NOTICES.md"),
    target: resolve(
      appRoot,
      "src-tauri",
      "resources",
      "generated",
      "licenses",
      "THIRD_PARTY_NOTICES.txt",
    ),
  },
];

function readTargetArg(argv) {
  const targetArgIndex = argv.indexOf("--target");
  if (targetArgIndex >= 0) {
    const target = argv[targetArgIndex + 1];
    if (!target || target.startsWith("--")) {
      throw new Error("Missing value for --target.");
    }
    return target;
  }

  const targetArg = argv.find((arg) => arg.startsWith("--target="));
  return targetArg ? targetArg.slice("--target=".length) : null;
}

function detectHostTarget() {
  if (process.platform === "win32" && process.arch === "x64") {
    return "x86_64-pc-windows-msvc";
  }
  if (process.platform === "darwin" && process.arch === "arm64") {
    return "aarch64-apple-darwin";
  }
  if (process.platform === "darwin" && process.arch === "x64") {
    return "x86_64-apple-darwin";
  }
  return null;
}

function main() {
  const hostTarget = detectHostTarget();
  const requestedTarget = readTargetArg(process.argv.slice(2));
  const target = requestedTarget ?? hostTarget;

  if (!target) {
    throw new Error(
      `Cannot infer a supported sidecar target for ${process.platform}/${process.arch}. ` +
        "Pass --target x86_64-pc-windows-msvc, --target aarch64-apple-darwin, or --target x86_64-apple-darwin.",
    );
  }

  const targetConfig = SUPPORTED_TARGETS.get(target);

  if (!targetConfig) {
    throw new Error(
      `Unsupported sidecar target: ${target}. Supported targets: ${Array.from(
        SUPPORTED_TARGETS.keys(),
      ).join(", ")}`,
    );
  }

  const build = execFileSync("cargo", [
    "build", "--locked", "--release", "--target", target,
    "--manifest-path", resolve(repoRoot, "core", "Cargo.toml"),
    "--bin", "core-server", "--message-format=json-render-diagnostics",
  ], { env: sidecarBuildEnv(target), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 16 * 1024 * 1024 });
  const artifact = build.trim().split("\n").map(line => JSON.parse(line)).find(
    event => event.reason === "compiler-artifact" && event.target.name === "core-server" && event.executable,
  );
  if (!artifact) throw new Error("Cargo did not report the Core executable.");
  const source = artifact.executable;
  const builtBytes = readFileSync(source);
  checkReleasePaths(builtBytes);
  if (target === "x86_64-pc-windows-msvc") writeWindowsNotices();

  const externalBinTarget = resolve(
    appRoot,
    "src-tauri",
    "binaries",
    targetConfig.destinationName,
  );
  const sidecarTargets = [externalBinTarget];

  if (targetConfig.portableDestinationName) {
    sidecarTargets.unshift(
      resolve(appRoot, "src-tauri", "target", "release", targetConfig.portableDestinationName),
    );
  }

  console.log(`Preparing Core sidecar for target ${target} from ${source}`);

  for (const sidecarTarget of sidecarTargets) {
    mkdirSync(dirname(sidecarTarget), { recursive: true });
    copyFileSync(source, sidecarTarget);
    if (!readFileSync(sidecarTarget).equals(builtBytes)) {
      throw new Error(`Copied sidecar content mismatch: ${sidecarTarget}`);
    }
    console.log(`Prepared Core sidecar: ${sidecarTarget}`);
  }

  for (const { source: noticeSource, target: resourceTarget } of generatedResourceCopies) {
    if (!existsSync(noticeSource)) {
      throw new Error(`Packaged resource source is missing: ${noticeSource}`);
    }
    mkdirSync(dirname(resourceTarget), { recursive: true });
    copyFileSync(noticeSource, resourceTarget);
    console.log(`Prepared packaged resource: ${resourceTarget}`);
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
