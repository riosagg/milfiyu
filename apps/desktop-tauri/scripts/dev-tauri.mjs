import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "vite";

// Only the server that acquired the WebView's origin can start the shell.
const vite = await createServer({ server: { host: "127.0.0.1", port: 5173, strictPort: true } });
try {
  await vite.listen();
  vite.printUrls();
  const shell = spawn("cargo", ["run", "--locked", "--manifest-path", "src-tauri/Cargo.toml"], {
    stdio: "inherit",
  });
  const [code] = await once(shell, "exit");
  process.exitCode = code ?? 1;
} finally {
  await vite.close();
}
