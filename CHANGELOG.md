# Changelog

[日本語](CHANGELOG.ja.md) · [Getting started](README.md)

## 0.3.0 · Windows x64 public preview

- Search source text and saved translations across all pages in Review. Narrow results by translation status, speaker or scene.
- Select Entire project in Translation QA to check more than 500 rows. Japanese dialogue checks follow passages across batch boundaries.
- See preparation and check progress and a breakdown by rule. Stopping keeps results received so far and shows how many rows remain. Restarting begins at the first row. Checked rows only still accepts up to 500 rows.

## 0.2.0 · Windows x64 public preview

- Create and open projects with a folder picker. Recent projects show their language pairs.
- If a row is still marked Untranslated, Review keeps your draft and asks you to choose a status before saving. You can restore a previous translation from history. Stale edits are checked before saving.
- Inspect interrupted translation runs and retry failed rows without repeating completed work. Check uncertain sends before trying again.
- Verify project backups and restore to a separate folder. Automatic backups are optional for each project.
- Before upgrading, close MILFIYU and copy the entire project folder. Open the copy in 0.2.0 and keep the original for 0.1.0. Keep source files and exports separately.

## 0.1.0 · Windows x64 public preview candidate

This is the first planned public preview. Check Releases on the official GitHub repository for availability.

### Review

- Changing the status filter while a list or page is loading now shows the first page for the latest selection. Previously, matching translations beyond the original page could appear to be missing.

### Windows startup and shutdown

- Desktop allows short Core writes to finish, bounds shutdown waits and uses a Windows Job Object when available to clean up its bundled Core on unexpected exit.
- The bundled Windows x64 Core starts without a separate Visual C++ Redistributable. When the registered WebView2 files are missing, the app can use a newer complete runtime in the standard machine installation folder.

### Translation and review

- Save an optional reasoning effort for local llama.cpp. With “Unspecified (server default)”, requests still omit the reasoning effort setting.
- Import TXT, Markdown, CSV, TSV, PO and XLIFF 1.2 / 2.0. Review source and translation side by side, save manual translations and export them without AI.
- Manage character voice, directed relationships, scenes and terms. Inspect shared references and per-row instructions in the translation size estimate.
- Preview local or hosted AI output and save the results you choose. Running a batch saves successes as it goes. Reviewed and manually fixed rows are protected by default.
- Japanese translations now receive a cue when dialogue continues across requests and surrounding context is enabled. Add **Check 「」 across dialogue segments** to recheck a complete saved passage.
- Check for kanji or applicable mandatory terms using explicit rules. Rechecking saved translations leaves the text untouched.
- Export CSV, TSV, Markdown, PO and XLIFF. Export a glossary as TBX Basic or reviewed and manually fixed translation pairs as TMX.

### Storage and privacy

- Fixed premature timeouts on Windows when local requests arrive in separate packets.
- The app asks you to confirm the destination for external translations and retries. The LM Studio, Ollama, llama.cpp and vLLM presets connect only to this PC. Custom OpenAI-compatible also accepts external HTTPS addresses.
- The project settings file `project.meta.json` has a 1 MiB limit. Updates that would exceed the limit leave the original file intact.
- API keys stay in memory during the session. Hosted translation previews send data before you save. Including full source paths in CSV or TSV is optional.
- The Windows package includes a list of runtime dependencies and their license texts.

### Limitations

There is no automatic update, migration or repair for old development databases, TMX import, DOCX, EPUB, PDF or OCR. Complex tags and formatting may change on export. Keep the app open during a translation run. Interrupted runs do not resume automatically.
