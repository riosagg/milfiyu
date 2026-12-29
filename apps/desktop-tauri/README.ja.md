# MILFIYU デスクトップ版の開発

[English](README.md) · [配布版のインストールと使い方](../../README.ja.md)

Windows x64 の公開用ソースから起動する手順です。Node.js 20.19 以上の20系または 22.12 以上、Rust 1.90 以上、Windows の Tauri 開発環境を用意してください。

## アプリを起動する

リポジトリのルートで実行します。

```powershell
npm.cmd ci --prefix apps/desktop-tauri
npm.cmd run tauri:dev:full --prefix apps/desktop-tauri
```

このコマンドは Core と同梱リソースを準備してアプリを起動します。Core を別に起動する必要はありません。起動後は [2行の翻訳例](../../README.ja.md) で取り込みと出力を確認できます。

ブラウザーで開発画面だけを使う場合は、最初の `npm.cmd ci` まで実行し、[Core を単独で起動する手順](../../core/README.ja.md) に進んでください。

## インストーラーを作らずに検証する

```powershell
npm.cmd run tauri:build:windows --prefix apps/desktop-tauri -- --no-bundle -- --locked
cargo test --manifest-path apps/desktop-tauri/src-tauri/Cargo.toml --locked
```

Tauri が Core を起動し、起動ごとに認証情報を発行します。React は `src/api/coreClient.ts` からローカル API を呼びます。SQLite の読み書きは Core が行います。AI モデルや認証情報は同梱しません。
