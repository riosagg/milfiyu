import { createHash, randomBytes } from "node:crypto";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tauriConfig from "./src-tauri/tauri.conf.json" with { type: "json" };

// devUrl is served by Vite. Keep the packaged policy free of HMR permissions.
const { "frame-ancestors": ancestors, ...policy } = tauriConfig.app.security.csp;
const devUrl = new URL(tauriConfig.build.devUrl);
const devSecurity: Plugin = {
  name: "milfiyu-dev-csp",
  apply: "serve",
  transformIndexHtml: {
    order: "post",
    handler() {
      const nonce = randomBytes(18).toString("base64");
      const preamble = react.preambleCode.replace("__BASE__", devUrl.pathname);
      const hash = createHash("sha256").update(preamble).digest("base64");
      const directives = {
        ...policy,
        "script-src": `${policy["script-src"]} 'sha256-${hash}'`,
        "style-src": `${policy["style-src"]} 'nonce-${nonce}'`,
        "connect-src": `${policy["connect-src"]} 'self' ws://${devUrl.host}`
      };
      const content = Object.entries(directives).map(([key, value]) => `${key} ${value}`).join("; ");
      return [
        { tag: "meta", attrs: { "http-equiv": "Content-Security-Policy", content }, injectTo: "head-prepend" },
        { tag: "meta", attrs: { property: "csp-nonce", nonce }, injectTo: "head-prepend" }
      ];
    }
  }
};

export default defineConfig({
  plugins: [react(), devSecurity],
  clearScreen: false,
  server: {
    port: Number(devUrl.port),
    host: devUrl.hostname,
    strictPort: true,
    // Browsers only honor frame-ancestors in an HTTP header.
    headers: { "Content-Security-Policy": `frame-ancestors ${ancestors}` }
  }
});
