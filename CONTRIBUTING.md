# Feedback and contributions

[日本語](CONTRIBUTING.ja.md) · [User guide](README.md)

For ordinary feedback, open **Issues → New issue** in the official repository and choose a form. Use [private reporting](SECURITY.md) for vulnerabilities, including sensitive dependency problems.

## Make a report easy to reproduce

- Give the app version, OS and installation method. For setup problems, say whether the SHA256 matched.
- List the screen, buttons, expected result and actual result. For translation problems, distinguish preview, saving a preview and running a batch.
- Use invented data such as the two lines in the [user guide](README.md). For AI issues, give the provider type and a public model name if appropriate.

Keep manuscripts, translations, API keys, private endpoints, DBs, exports, logs, prompts, raw responses and identifying screenshots out of the report.

## Code and documentation

Public pull requests are generally closed to unsolicited changes during this preview. Please discuss the issue first. If a maintainer requests a contribution, the terms are agreed individually before acceptance under the [project license](LICENSE).

For requested changes, see [Desktop](apps/desktop-tauri/README.md) and [Core](core/README.md). Keep project database access and provider requests inside Core. Check the license before introducing dependencies. Run checks relevant to the change, including `git diff --check` for documentation. Never submit credentials, local projects, caches, logs or binaries.
