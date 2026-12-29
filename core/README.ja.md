# MILFIYU Core

[English](README.md) · [配布版の使い方](../README.ja.md) · [デスクトップ版の開発](../apps/desktop-tauri/README.ja.md)

このディレクトリには MILFIYU の翻訳処理を担う Core Engine と、アプリからのリクエストを受け付ける Core Server が入っています。

Core はプロジェクトの保存、SQLite の読み書き、原稿の取り込み、訳文の書き出しを担当します。翻訳に使う文脈を組み立て、選択した AI サービスと通信するのも Core です。デスクトップ画面と Tauri は同じ PC 上の HTTP API を通じて Core と通信します。

## 起動と認証

- Core は `127.0.0.1` で接続を待ち受けます。
- API へのリクエストには `Authorization: Bearer <token>` が必要です。
- 配布版では Tauri が同梱の Core を別プロセスとして起動し、起動ごとに新しい接続トークンを React の画面に渡します。Core を手動で起動する必要はありません。
- プロジェクトフォルダーと SQLite データベースは利用者が指定した保存先にだけ作成します。
- このプレビュー版では AI サービスの API キーを実行中だけ保持します。Core はキーを保存しません。
- AI サービスからの生の応答は保存しません。

## Core を単独で起動する

ブラウザーで開発画面を使う場合や API を直接確認する場合の手順です。リポジトリのルートで PowerShell を開き、次のコマンドを実行します。接続トークンは起動のたびに作り直します。ほかの人から画面が見えない場所で実行し、値をファイルやログに残さないでください。

```powershell
Set-Location -LiteralPath .\core
$env:MILFIYU_CORE_TOKEN = [Guid]::NewGuid().ToString("N") + [Guid]::NewGuid().ToString("N")
$env:MILFIYU_CORE_TOKEN
cargo run -- --port 4517
```

ブラウザーで開発画面を開くには、別の PowerShell でリポジトリのルートから次のコマンドを実行します。初回は先に [デスクトップ版の開発手順](../apps/desktop-tauri/README.ja.md) の `npm.cmd ci` で依存関係をインストールしてください。

```powershell
npm.cmd run dev --prefix apps/desktop-tauri
```

表示された URL を開きます。「API設定」の「手動起動したCoreの接続トークン」に先ほどの値を入力し、「Core接続確認」を押します。AI サービスの API キーとは別の値です。

API を直接確認するには、別の PowerShell 7 で次のコマンドを実行し、起動中の Core の接続トークンを入力します。

```powershell
$env:MILFIYU_CORE_TOKEN = Read-Host -MaskInput
Invoke-RestMethod -Headers @{Authorization = "Bearer $env:MILFIYU_CORE_TOKEN"} -Uri http://127.0.0.1:4517/api/health
```

確認後は起動したプロセスを Ctrl+C で停止し、接続トークンを設定した各 PowerShell で環境変数を削除します。

```powershell
Remove-Item Env:MILFIYU_CORE_TOKEN
```

テストは `core` ディレクトリで実行します。

```powershell
cargo test
```

## ソースコードの構成

| 場所 | 主な処理 |
|---|---|
| `src/main.rs` | HTTP リクエストの受け付け、振り分け、解析、応答の作成 |
| `src/projects.rs` | プロジェクトフォルダーの作成と読み込み、メタデータの検証 |
| `src/storage.rs` | SQLite スキーマの初期化、プロジェクトのデータベースの検証 |
| `src/layers/` | 取り込み、書き出し、セグメント、人物、用語集、関係性、作品の文脈、文脈のプレビュー、翻訳 |
| `src/tests.rs` | Core の API と動作のテスト |

## データベースへのアクセス

`project.db` を直接読み書きするのは Core だけです。React と Tauri からプロジェクトの操作、取り込み、書き出し、行の更新、AI 翻訳のプレビューや実行を行うときは Core API を使ってください。

初回の公開用ソースには、内部設計、API リファレンス、スキーマ、プロンプトの文脈、実装上の制約、リリース準備の詳細資料は含めていません。
