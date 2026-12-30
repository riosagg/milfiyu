# Feedback and contributions

[日本語](CONTRIBUTING.ja.md) · [User guide](README.md)

For ordinary feedback, open **Issues → New issue** in the official repository and choose a form. Use [private reporting](SECURITY.md) for vulnerabilities, including sensitive dependency problems.

## Make a report easy to reproduce

- Give the app version, OS and installation method. For setup problems, say whether the SHA256 matched.
- List the screen, buttons, expected result and actual result. For translation problems, distinguish preview, saving a preview and running a batch.
- Use invented data such as the two lines in the [user guide](README.md). For AI issues, give the provider type and a public model name if appropriate.

Keep manuscripts, translations, API keys, private endpoints, DBs, exports, logs, prompts, raw responses and identifying screenshots out of the report.

## Code and documentation

We welcome pull requests for code and documentation. You can submit a pull request without opening an issue first. Describe the purpose of the change and how you checked it. The maintainer reviews each proposal and decides whether to accept it individually.

For larger changes, you can discuss the idea in an issue before starting work. Please [report vulnerabilities privately](SECURITY.md) and keep details out of public issues and pull requests.

### Your first pull request

Read the [contribution terms](#contribution-terms-v10) below. If you agree, post this comment from your own GitHub account on your first pull request. You can also use the [Japanese wording](CONTRIBUTING.ja.md#初回のプルリクエスト).

> I agree to the MILFIYU Contribution Terms v1.0 and confirm I have authority to submit my contribution under these terms.

One comment per contributor covers this PR and later PRs under the same version. Each co-author contributing original work should comment individually. If you have already agreed, you can link your earlier comment. The maintainer checks consent before merging. If the terms change, we will ask you to agree to the new version for future contributions. Ordinary issues and feedback need no agreement.

### Contribution terms v1.0

- **You keep your copyright.** These terms cover the original code and documentation you intentionally submit by pull request for inclusion in MILFIYU. You remain free to use your own work elsewhere.
- **You grant riosagg** a worldwide, perpetual, irrevocable, non-exclusive, royalty-free copyright license to use, reproduce, modify, translate, publish, distribute, sell and sublicense your contribution and adaptations as part of developing, maintaining and offering MILFIYU. This includes paid editions and distribution under different license terms. No payment is due unless separately agreed in writing.
- **You confirm you can grant these rights.** Obtain any necessary employer or other rights-holder permission. Identify third-party material and its source and license in the PR. Those materials remain under their own licenses.

If riosagg explicitly requests a contribution, agree on its terms individually before acceptance under [section 3 of the license](LICENSE). This English text governs if the Japanese translation differs.

### Before submitting

For development instructions, see [Desktop](apps/desktop-tauri/README.md) and [Core](core/README.md). Keep project database access and provider requests inside Core. Check the license before introducing dependencies. Run checks relevant to the change, including `git diff --check` for documentation. Never submit credentials, local projects, caches, logs or binaries.
