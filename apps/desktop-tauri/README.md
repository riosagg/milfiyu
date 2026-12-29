# MILFIYU desktop development

[日本語](README.ja.md) · [Install and use the packaged app](../../README.md)

These steps use the public source on Windows x64. Install Node.js 20.x from 20.19 or Node.js 22.12 or newer, Rust 1.90 or newer and the Tauri prerequisites for Windows.

## Launch the app

From the repository root, run

```powershell
npm.cmd ci --prefix apps/desktop-tauri
npm.cmd run tauri:dev:full --prefix apps/desktop-tauri
```

The launcher prepares Core and the packaged resources, then starts the app. Core starts automatically. Try the [two-line walkthrough](../../README.md) to check import and export.

For browser-only development, run just the first command above to install dependencies. Then follow [Run Core separately](../../core/README.md).

## Check a build without creating an installer

```powershell
npm.cmd run tauri:build:windows --prefix apps/desktop-tauri -- --no-bundle -- --locked
cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml --locked
```

Tauri launches Core with a new session token on each start. React calls the local API through `src/api/coreClient.ts`. Core handles SQLite access. The package includes no AI models or provider credentials.
