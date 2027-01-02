MILFIYU 0.3.0  |  Windows x64  |  Public Preview
日本語の後に英語の案内があります。English follows Japanese.

日本語
======

はじめに
--------
最初は公開しても問題のない短い文章で試してください。
AI は任意です。開発ツールやモデルを別途入れなくても手で訳せます。

配布元とインストール
--------------------
公式 GitHub の Releases で 0.3.0 を開き、Assets から次の2点を取得します。
  Milfiyu_0.3.0_x64-setup.exe
  SHA256SUMS.txt
実行前に、両方を保存したフォルダーで PowerShell を開きます。

  (Get-FileHash -LiteralPath .\Milfiyu_0.3.0_x64-setup.exe -Algorithm SHA256).Hash

64桁の値をリリース本文と SHA256SUMS.txt のインストーラーの値と照合します。
値が一致しても発行元は証明できません。
インストーラーは未署名です。SmartScreen や「発行元不明」の警告が
出る場合があります。入手元や値が不明、値が異なる、端末の保護機能が
実行を禁止した場合は中止してください。保護機能は無効にしないでください。
確認後にインストールします。自動で起動しなければ、スタートメニューから
Milfiyu を開きます。
表示には Microsoft Edge WebView2 Runtime が必要です。Core は自動で起動します。

Windows x64 版の Core を使うために Visual C++ ランタイムを別途インストールする必要はありません。WebView2 が未導入の場合は、初回のセットアップにインターネット接続が必要です。画面が開かない場合は、Microsoft の公式サイトから WebView2 Evergreen Runtime をインストールまたは修復し、アプリを再起動してください。

2行を訳して CSV にする
-----------------------
次の2行をメモ帳で gate.txt として UTF-8 で保存します。

  Wait at the North Gate.
  I'll bring the map.

1. ダッシュボードで「新規プロジェクト」を開き、作品名、原文言語（英語）、翻訳先言語（日本語）を指定します。
   「参照」で保存場所の親フォルダーを選び、作成先を確認して「作成」を押します。
2. インポートで TXT を選び、gate.txt を指定して「TXTを取り込む」を押します。
3. レビューで1行目を選びます。「北門で待っていてください。」と入力して
   「確認済みにする」を押します。2行目も「地図は私が持っていきます。」
   と入力し、「確認済みにする」を押します。
4. エクスポートで CSV と「レビュー済みのみ」を選び、「プレビューを実行」で
   対象2件を確認します。「CSVを実行」でプロジェクトの exports に保存します。
   0件なら各行が「確認済み」または「修正済み」か確認してください。

AI を試す場合
-------------
AI 翻訳のプレビューでも、保存前に原文を接続先に送ります。
送信してよい原稿か、料金がかかるかを先に確認してください。

・同じ PC の LM Studio でモデルを読み込み、Developer でサーバーを起動します。
  「API設定」で LM Studio を選び、Base URL（例 http://127.0.0.1:1234/v1）と
  モデル名をサーバーに合わせます。認証が必要な場合のみキーを入力します。
・このPCの llama.cpp に接続する場合は「API設定」で「llama.cpp」を選び、
  Base URL とモデル名を入力すると「推論強度」を選べます。初期値は
  「指定なし（サーバー既定）」です。指定しなくても推論する場合があります。
  対応するモデルとサーバーでは low、medium、high、xhigh を指定できます。
  まずは1行だけ訳してみてください。
  「API設定を保存」で次回起動時にも引き継ぎます。接続先かモデルを変更すると
  指定が解除されます。元の動作に戻すには「指定なし」を選び、保存します。
・外部 API は OpenAI または Anthropic Claude を選択し、HTTPS の接続先と
  モデル名を確認して API キーを入力します。
・新しいプロジェクトに gate.txt を取り込みます。「セグメント」でチェックを
  すべて外し、未翻訳の1行を選びます。
  「通常翻訳」で「AI翻訳プレビューを実行」を押します。外部サービスを使う場合は
  表示された送信先を確認し、「この送信先で翻訳」を押すと原文と文脈が送られます。
  意図した送信先と違う場合はキャンセルしてください。再試行時も確認が必要です。
  採用する場合は「このAI翻訳結果を保存」を押し、レビューで確認済みにします。
  「まとめて翻訳」の「翻訳を実行」は成功した訳を順次保存します。
・用語集で North Gate を「北門」として確認し、人物・関係性・章やシーンを
  登録できます。行にチェックを入れ「目安を計算」から共通情報と行別指示を確認します。
  「翻訳QA（読み取り専用）」で検査を追加し、保存済み訳文の漢字や必須用語を
  再検査できます。日本語訳には「複数行の会話でかぎ括弧を照合」も使えます。
  台詞の最初から最後までを含めて再検査してください。訳文は変わりません。
  意味や口調は人が確認してください。
・「レビュー」では、ページをまたいで原文と保存した訳文を検索できます。
  「翻訳QA」で「プロジェクト全件」を選ぶと、500行を超える作品も検査できます。
  停止すると受け取った分の結果が残ります。再検査は先頭から始まります。
  「チェックした行のみ」は1回500行までです。

保存・バックアップ・問い合わせ
------------------------------
送信内容には周辺の文、人物、関係性、用語、場面の情報が含まれることがあります。
ローカルで完結させる場合は外部に転送しないモデルと接続先を使ってください。
接続先やモデル名は保存できます。API キーは再起動時に再入力します。
更新前にアプリを閉じ、作品フォルダー全体を別の場所にコピーしてください。
ダッシュボードから保存済みの作品をバックアップし、別フォルダーへ復元できます。
自動バックアップは作品ごとに有効にします。初期状態はオフです。
バックアップは暗号化されません。未保存の編集、取込元の原稿、出力は含まれません。
1行だけ戻すときはレビューの「訳文の変更履歴」を開いてください。
旧開発版 DB の移行・修復には未対応です。旧版を保管し、新規に原稿を取り込みます。
自動更新はありません。複雑な書式は出力を確認してください。
通常の不具合は公式 GitHub の Issues へ。脆弱性は Security and quality の
Report a vulnerability から非公開で報告します。原稿、訳文、ログ、DB、鍵、
プロンプト、AI の生応答は添付しないでください。架空の例をお使いください。
利用条件は MILFIYU Community License、通知は NOTICE.txt と licenses にあります。
Windows の実行時依存の本文は licenses/LICENSES/Windows-runtime.txt にあります。


English
--------

Getting started
---------------
Try a short, non-confidential text first. You can translate by hand
without an AI account, a model or development tools.

Download and install
--------------------
Open version 0.3.0 under Releases on the official MILFIYU GitHub repository.
Download both assets to the same folder.

  Milfiyu_0.3.0_x64-setup.exe
  SHA256SUMS.txt

Before running the installer, open PowerShell there and run

  (Get-FileHash -LiteralPath .\Milfiyu_0.3.0_x64-setup.exe -Algorithm SHA256).Hash

Match all 64 characters against the release notes and the installer entry in
SHA256SUMS.txt. A match cannot establish who published the file.
The installer is unsigned. Windows may show a SmartScreen or unknown
publisher warning. Stop if the source or
hash is uncertain, the values differ or your device blocks execution.
Keep device protection enabled. After verification, run setup.
If the app does not start automatically, open Milfiyu from Start.
Microsoft Edge WebView2 Runtime displays the interface.
Core starts automatically.

The Windows x64 Core needs no separate Visual C++ Redistributable. If WebView2 is missing, setup needs an internet connection. If the window fails to open, install or repair the WebView2 Evergreen Runtime from Microsoft and restart the app.

Translate two rows and export CSV
--------------------------------
Use Notepad to save these lines as gate.txt in UTF-8.

  Wait at the North Gate.
  I'll bring the map.

1. In Dashboard, select New project. Enter a title and choose English to Japanese.
   Browse to a parent folder, check the resulting path and click Create.
2. In Import, select TXT and gate.txt. Click Import TXT.
3. In Review, select row one. Enter 北門で待っていてください。 and click
   Mark as reviewed. Repeat for row two with 地図は私が持っていきます。
4. In Export, choose CSV and Reviewed only. Click Run preview. Expect two
   eligible rows. Click Export CSV to write the file under exports in your
   project folder. If none qualify, check for Reviewed or Manual fixed.

Optional AI translation
-----------------------
An AI translation preview sends source text to the selected endpoint
before you save anything. Check permission and costs first.

* For LM Studio on this PC, load a model and start the server in Developer.
  In API Settings, select LM Studio and match the Base URL (for example
  http://127.0.0.1:1234/v1) and model name. Add a key if authentication is on.
* For a local llama.cpp server, choose llama.cpp in API Settings. Enter the
  Base URL and model name to enable Reasoning effort. The default is
  Unspecified (server default). The server may still use reasoning.
  Compatible servers and models accept low, medium, high or xhigh.
  Try a single preview first. Save API settings to
  retain the choice after restart. Changing the URL or model clears it.
  Select Unspecified and save to restore the previous behavior.
* Select OpenAI or Anthropic Claude, verify the HTTPS address and enter
  the model name and API key.
* Import gate.txt into a new project. Clear all checkboxes and select a row
  marked Untranslated in Segments. In Normal translation, click
  Run AI translation preview.
  For external services, check the destination before clicking Send and
  translate. Cancel if it is unexpected. Check again on each retry.
  A preview sends text and context. To keep it, click Save this AI translation
  result, then check it in Review and mark it as reviewed. Run translation
  under Batch translation saves successful results as the run progresses.
* Confirm North Gate as 北門 in Glossary. Add characters, relations and scenes.
  Check rows and choose Calculate estimate to inspect shared references and
  per-row instructions. In Translation QA (read-only), add a check and recheck
  saved translations for kanji or mandatory terms. For Japanese, add Check 「」
  across dialogue segments and include every row of the passage in the recheck.
  Review meaning and tone yourself.
* Search source text and saved translations across all pages in Review.
  In Translation QA, choose Entire project to check more than 500 rows.
  Stop keeps the results received so far. Restart begins at the first row.
  Checked rows only is limited to 500 rows per request.

Storage, backup and support
---------------------------
Requests can include nearby lines, characters, relationships, terms and scene
notes. For local work use an endpoint and model that do not forward requests.
You can save the endpoint and model name. Re-enter API keys after restarting.
Before upgrading, close MILFIYU and copy the entire project folder elsewhere.
Use Dashboard to back up saved work and restore it into a new folder.
Automatic backups are off by default. Enable them for each project as needed.
Backups are unencrypted and exclude unsaved edits, original files and exports.
To restore one row, open its translation history in Review.
Older development databases have no automatic migration or repair. Keep a copy
and import the original text into a new project. Check complex formatting
after export. There is no automatic update.
Use Issues on the official repository for ordinary bugs. For vulnerabilities,
use Security and quality, then Report a vulnerability privately. Use invented
examples. Omit manuscripts, translations, logs, databases, keys, prompts and
raw AI responses. See the MILFIYU Community License, NOTICE.txt and licenses.
Windows runtime license texts are in licenses/LICENSES/Windows-runtime.txt.
