# MILFIYU Core

[日本語](README.ja.md) · [Use the packaged app](../README.md) · [Desktop development](../apps/desktop-tauri/README.md)

This directory contains the MILFIYU Core Engine / Core Server.

Core handles project storage, SQLite access, imports and exports. It prepares the context for translation and sends requests to the selected AI service. The desktop UI and Tauri shell communicate with Core through the local HTTP API.

## Runtime Model

- Core binds to `127.0.0.1`.
- API requests require `Authorization: Bearer <token>`.
- In packaged desktop builds, Tauri starts Core as a separate process and provides a fresh token to the React UI on each launch. You do not need to start Core manually.
- Project folders and SQLite project databases are created only at user-selected project paths.
- API keys are runtime-only in the current preview path and are not saved by Core.
- Raw provider responses are not persisted.

## Run Core separately

Use these steps for browser development or direct API checks. Open PowerShell at the repository root. Generate a fresh token on every launch. Keep the terminal private and keep the token out of files and logs.

```powershell
Set-Location -LiteralPath .\core
$env:MILFIYU_CORE_TOKEN = [Guid]::NewGuid().ToString("N") + [Guid]::NewGuid().ToString("N")
$env:MILFIYU_CORE_TOKEN
cargo run -- --port 4517
```

To use the browser UI, open a separate PowerShell session at the repository root. On first use, install dependencies with the `npm.cmd ci` command in [Desktop development](../apps/desktop-tauri/README.md). Then run

```powershell
npm.cmd run dev --prefix apps/desktop-tauri
```

Open the URL shown in the terminal. In **API Settings**, enter the token in **Session token for manually started Core** and click **Core connection check**. Keep this token separate from your AI provider’s API key.

For a direct API check, run these commands in another PowerShell 7 session. Enter the running Core’s token when prompted.

```powershell
$env:MILFIYU_CORE_TOKEN = Read-Host -MaskInput
Invoke-RestMethod -Headers @{Authorization = "Bearer $env:MILFIYU_CORE_TOKEN"} -Uri http://127.0.0.1:4517/api/health
```

After testing, stop the processes you started with Ctrl+C and clear the variable in each PowerShell session where you set it.

```powershell
Remove-Item Env:MILFIYU_CORE_TOKEN
```

Run tests from the `core` directory.

```powershell
cargo test
```

## Source Layout

- `src/main.rs`: HTTP entry point, routing, request parsing, and response helpers.
- `src/projects.rs`: project folder creation/opening and metadata validation.
- `src/storage.rs`: SQLite schema initialization and project DB validation.
- `src/layers/`: feature services for imports, exports, segments, characters, glossary, relations, work contexts, context preview, and translation flows.
- `src/tests.rs`: Core API and behavior tests.

## Database access

Only Core reads or writes `project.db` directly. React and Tauri must use the Core API for project operations, imports, exports, segment updates, translation previews and translation runs.

The initial public source release excludes internal documentation on architecture, the API reference, schema, prompt context, implementation constraints and release preparation.
