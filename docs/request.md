# 依頼
AWS Lambda で動くWebアプリを、このリポジトリに構築してください。

## 作るもの
マンション駐車場の一時利用予約アプリ。機能は docs/spec.md(配置済み)に従う。(仮)の項目はその前提で実装し、最後に一覧で報告する。

## 技術(変更したい場合は先に相談)
- TypeScript(strict, ESM) / Node.js 24 / arm64
- Hono + Hono JSX(SSR)。htmx は必要な場合のみ
- DB は node:sqlite(DatabaseSync)+ 素のSQL、入力検証は Zod
- Serverless Framework v4 + API Gateway HTTP API(ap-northeast-1、ビルド用プラグインなし)
- テストは Vitest、lint/整形は Biome

## 構成
src/{lambda.ts, local.ts, app.ts, routes/, views/, repo/, db/store.ts, db/migrations.ts} と test/
SQLは repo/ だけに書く。
構成は docs/architecture.md(配置済み)に従う。構成を変えたら同じコミットで更新する。

## 永続化の仕様
- DBの正本は S3 の1ファイル。Lambda では /tmp に作業コピーを置く
- 読み書きの前に If-None-Match(ETag)付き GET で最新化する(304なら再利用)
- 書き込みは read() / write() のうち write() を使い、COMMIT後に DB全体を PUT してから応答する
- PUT は If-Match(新規作成は If-None-Match: *)。412/409 は取り直して再実行(最大5回)
- 失敗した書き込みのローカルコピーは再利用しない
- write() のコールバックは同期・副作用なし
- WAL は使わない。スキーマは PRAGMA user_version で管理し、適用済みは編集しない
- バケットはバージョニング有効、削除時は Retain
- IAM は対象バケットの s3:GetObject / s3:PutObject / s3:ListBucket と、SES の送信のみ

## 認証とセキュリティ
- 認証はメールリンク(仕様は docs/spec.md)。設定値と秘密情報は SSM Parameter Store から渡し、コードに書かない
- フォームには CSRF 対策、SQLはプレースホルダ必須

## 進め方
各段階の最後に npm run check を通し、コミットしてから次へ進む。
1. 雛形、CLAUDE.md(この依頼の技術・永続化ルールを記載)、npm run check
2. db/store.ts とテスト。S3 はテスト用の差し替え実装にし、競合と失敗時も検証する
3. 認証、予約と承認、集計、メール通知(ローカルはコンソール出力)
4. serverless.yml と README(初回設定、デプロイ、削除の手順)

## 完了条件
- npm run check が成功する
- AWSなしで npm run dev が起動し、ローカルファイルに保存できる
- 同時書き込みのテストで更新が失われない
- serverless package が成功する(認証情報が必要で実行できなければ、その旨を報告する)

## 守ること
- AWSへのデプロイ、リソースの作成・削除はしない(私が実行します)
- 秘密情報をリポジトリに入れない
- ライブラリのAPIは、記憶に頼らずインストール済みの版の型定義か公式ドキュメントで確認する
- テストを通すためにテストを弱めない
- 最後に、できたこと・未確認のこと・私がやる作業を報告する
