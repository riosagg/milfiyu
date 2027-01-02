# MILFIYU

[日本語](README.ja.md) · [Commercial use and licensing](#commercial-use-and-licensing) · [Changelog](CHANGELOG.md) · [Privacy and security](SECURITY.md)

Translate stories and game dialogue on Windows with the speaker, listener and scene in view. Keep character voices, relationships and terms in separate layers, then see which instructions apply to each line. **You can try the entire path from a text file to a translated CSV without AI.**

## Install on Windows x64

Version 0.3.0 is a preview. Try the sample below first and keep your original files safe. The installer includes the desktop app and its local Core process. You can start without developer tools, an AI model or an account.

1. Open the [MILFIYU v0.3.0 release](https://github.com/riosagg/milfiyu/releases/tag/v0.3.0). Under **Assets**, download `Milfiyu_0.3.0_x64-setup.exe` and `SHA256SUMS.txt` to one folder.
2. Open PowerShell in that folder. Compare all 64 characters of the result below with the value in the release notes and the entry for the installer in `SHA256SUMS.txt`. Letter case does not matter.

   ```powershell
   (Get-FileHash -LiteralPath .\Milfiyu_0.3.0_x64-setup.exe -Algorithm SHA256).Hash
   ```

3. **This installer is unsigned.** Windows may show a [SmartScreen](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/smartscreen-reputation) or unknown publisher warning. A matching [file hash](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/get-filehash) checks file contents. It cannot establish who published the file. Stop if you cannot verify the source or hash, the values differ or your device blocks the installer. Keep device protection enabled.
4. After verification, run the installer and follow the prompts. If the app does not start automatically, open **Milfiyu** from the Start menu. Wait for Core to connect. The app uses the [Microsoft Edge WebView2 Runtime](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/distribution).

The Windows x64 Core needs no separate Visual C++ Redistributable. If WebView2 is missing, setup needs an internet connection. If the window fails to open, install or repair the WebView2 Evergreen Runtime from [Microsoft](https://developer.microsoft.com/en-us/microsoft-edge/webview2/) and restart the app.

## Translate two lines by hand

Paste these lines into Notepad and save them as `gate.txt` in UTF-8.

```text
Wait at the North Gate.
I'll bring the map.
```

1. On the **Dashboard**, select **New project**. Enter “North Gate” as the title. Choose English as the source language and Japanese as the target. Select a parent folder, check the resulting path and select **Create**.
2. In **Import**, choose TXT, select `gate.txt` and click **Import TXT**. **Segments** should show two rows in the original order.
3. In **Review**, select the first row. Enter `北門で待っていてください。` in **Translation** and click **Mark as reviewed**. Repeat for the second row with `地図は私が持っていきます。`.
4. In **Export**, choose CSV and **Reviewed only**. Click **Run preview**. Once you see two eligible rows, click **Export CSV**. Open the file in the project's `exports` folder and check that both translations appear in order.

**Zero eligible rows?** Check the text and status in Review. “Reviewed only” includes the statuses “Reviewed” and “Manual fixed”.

## Apply context to the right line

Imagine Mina speaking politely to her senior colleague Kai.

| Where | What to try |
|---|---|
| Characters, Speaker Tags and Listener Tags | Register Mina and Kai. Tag Mina as the speaker and Kai as the listener on the dialogue rows. |
| Relations | Set a polite tone for Mina speaking to Kai. Set the reverse direction separately. |
| Chapters / Scenes | Select the range for their meeting at the gate and add a scene note. |
| Glossary | Enter `North Gate` with the Japanese translation `北門` and confirm the entry. |

In **Segments**, check the rows. Under **Normal translation**, click **Calculate estimate** and expand **Layer routing audit (no translation call)**. Compare the shared references with the instructions for each line. For instance, the gate name belongs to row one. Calculating an estimate does not call the model.

In **Translation QA (read-only)**, choose a rule such as **Check applicable mandatory terms** and click **Add check**. Select **Entire project** and click **Recheck saved translations against current settings** to check the full project, including works longer than 500 rows. **Checked rows only** still accepts up to 500 rows per check.

Click **Stop** to see results received so far and the number of rows remaining. Restarting begins at the first row. Open **Breakdown by rule** to see which checks could not run. QA leaves the text untouched. In **Review**, search source text or saved translations across the project to check wording, meaning and tone.

For Japanese translations, add **Check 「」 across dialogue segments**. Save the text and recheck all rows of each passage together. The check uses paired “…” or 「…」 in the source to identify a passage. Selecting only part of a passage leaves it unchecked.

## Try AI on one line

Import the same text into a fresh project so you can try an untranslated row. Supply your own model or provider account.

**An AI translation preview sends source text to the selected endpoint before you save anything.** Check costs, data handling and permission to send the text before proceeding.

- **LM Studio on this PC.** Load a model and [start the server in Developer](https://lmstudio.ai/docs/developer/core/server). In MILFIYU, open **API Settings** and select **LM Studio**. Match the Base URL (for example `http://127.0.0.1:1234/v1`) and model name to your server. Enter a key if you enabled authentication.
- **Local llama.cpp.** Select **llama.cpp** in **API Settings** and enter the local Base URL and model name. With **Unspecified (server default)**, the server may still use reasoning. Compatible servers and models let you choose low, medium, high or xhigh. Click **Save API settings** to keep your choice after restarting. Changing the URL or model clears it.
- **Hosted API.** In **API Settings**, select **OpenAI** or **Anthropic Claude**. Verify that the HTTPS Base URL belongs to the intended service. Enter an available model name and your API key. **Custom OpenAI-compatible** also accepts external HTTPS addresses.

**Core connection check** tests the app's local connection. To test the AI service, follow these steps.

1. In **Segments**, clear the checkboxes and click one untranslated row. Under **Normal translation**, click **Run AI translation preview**. For external services, check the destination before clicking **Send and translate**. Cancel if it is unexpected. Each retry asks again.
2. Read the draft. A preview alone does not save the translation. To keep it, click **Save this AI translation result**. In **Review**, edit as needed and click **Mark as reviewed**. You can now export it using the steps above.
3. For multiple rows, **Preview selected range** still needs a separate save. Under **Batch translation**, click **Create translation plan** and then **Run translation**. Successful translations are saved as the run progresses. **Stop after this batch** lets the current batch finish. Check which rows were saved, failed or remain pending before retrying.

## Protect your project

- Depending on settings, a request can include surrounding lines, characters, relationships, glossary entries and scene notes. Shared context can travel with a batch even when instructions apply to individual rows. For local work, use a local endpoint and model that do not forward requests elsewhere.
- API keys stay in memory for the session. **Save API settings** can retain the endpoint and model name. Re-enter your key after restart. Keep credentials out of URLs. MILFIYU does not persist raw provider responses.
- Closing MILFIYU leaves your model server running. The server decides when to stop generation after a disconnect. If a request stays active, check whether an API relay is keeping the connection open.
- Before opening an older project in 0.3.0, close the app, copy the entire project folder and use **Open project** on the copy. Keep manuscripts and exports separately.
- Use the translation history in **Review** to recover a previous translation. For a project backup, verify it on the **Dashboard** and restore it to a separate folder. Automatic backups are opt-in for each project.
- Older development databases have no automatic migration or repair. If one fails to open, preserve it and import your source into a fresh project. This will not transfer prior translations or settings.

## Formats and help

Import TXT, Markdown, CSV, TSV, PO or XLIFF 1.2 / 2.0. Export translations as CSV, TSV, Markdown, PO or XLIFF 1.2 / 2.0. Import or export glossary entries as TBX Basic. Export reviewed or manually fixed translation pairs as TMX.

Complex formatting may change. DOCX, EPUB, PDF, OCR, TMX import, auto-update and public macOS distribution are outside this preview.

Use the official repository's **Issues** tab for ordinary problems. Give a small invented example and omit manuscripts, translations, keys, databases and logs. Follow the [private reporting instructions](SECURITY.md) for vulnerabilities.

## Commercial use and licensing

**Individuals, companies, and other organizations can use MILFIYU for commercial translation.** You can translate internal documents, manuals for your products, and books or games you sell. You can also deliver translations to clients for a fee. None of these uses requires separate permission from the developer.

You can modify MILFIYU for personal use or use within your organization. You need prior written permission from the developer to redistribute a modified version or offer MILFIYU's translation features to third parties through a web service or API.

Even a preview sends source text to the AI provider. Before using an external provider, check your organization’s policies, client agreements, and confidentiality obligations.

See the [MILFIYU Community License](LICENSE) and [third-party notices](licenses/THIRD_PARTY_NOTICES.md). The [license for Windows version 0.1.0](https://github.com/riosagg/milfiyu/blob/v0.1.0/LICENSE) remains unchanged.

## Contributing

We welcome pull requests for code and documentation. The maintainer reviews each proposal individually. For your first PR, read the [contribution terms](CONTRIBUTING.md#your-first-pull-request) and leave a short comment to confirm your agreement. You keep your copyright.

[Desktop development](apps/desktop-tauri/README.md) · [Core](core/README.md) · [Feedback](CONTRIBUTING.md) · [Notice](NOTICE)
