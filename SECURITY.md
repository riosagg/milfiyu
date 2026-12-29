# Security and reporting

[日本語](SECURITY.ja.md) · [Getting started](README.md)

## Report a vulnerability privately

1. In the official GitHub repository, open **Security and quality** (or **Security**) and choose **Report a vulnerability**.
2. Include the version, OS, affected feature, likely impact and minimal steps using invented data. Submit through the private form.
3. If the button is missing, check [GitHub's private reporting instructions](https://docs.github.com/en/code-security/how-tos/report-and-fix-vulnerabilities/report-privately). Keep details out of public issues while the private channel is unavailable. There is no dedicated security email.

After publication, fixes will target the latest public preview. Backports are considered individually.

## Ordinary issues

Follow the [feedback guide](CONTRIBUTING.md) and use a small fictional example. **Omit these items from both public and private reports.**

- Real manuscripts or translations, prompts, raw provider responses, headers and logs
- API keys, tokens, private keys, certificates, `.env` files and private endpoints
- `project.db`, backups, project folders and exports containing real data
- Screenshots exposing names, folder paths, text or account details

## Where text goes

Manual translation and QA of saved translations do not require an external AI service. Even a preview sends source text and selected context to your chosen endpoint. Context can include nearby lines, characters, relationships, scenes and terms. Discarding the result cannot undo transmission. Check the service's terms and your authority to share the text first.

The desktop app uses a new connection token on each launch to communicate with Core on the same PC. Core sends AI translation requests to the endpoint you select. MILFIYU keeps API keys in memory during the session and does not store raw provider responses. The app can remember endpoint addresses, model names and the last project location. Keep API keys and other secrets out of URLs.

Exports may include source text and translations. Check the columns and contents before sharing a file.
