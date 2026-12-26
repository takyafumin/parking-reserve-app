# parking-reserve-app

マンション駐車場の一時利用予約アプリ。機能は docs/spec.md、構成は docs/architecture.md に従う。
構成を変えたら、同じコミットで docs/architecture.md を更新する。

## コマンド

- `npm run dev` … AWSなしで起動 (http://localhost:3000、DBは data/app.db)
- `npm run check` … 型検査・lint・テスト。コミット前に必ず通す
- `npm run format` … Biome で整形
- `npm run package` … serverless package

## 技術 (変更したい場合は先に相談)

- TypeScript (strict, ESM) / Node.js 24 / arm64
- Hono + Hono JSX (SSR)。htmx は必要な場合のみ
- DB は node:sqlite (DatabaseSync) + 素のSQL、入力検証は Zod
- Serverless Framework v4 + API Gateway HTTP API (ap-northeast-1、ビルド用プラグインなし)
- テストは Vitest、lint/整形は Biome

## 永続化のルール

- DBの正本は S3 の1ファイル。Lambda では /tmp に作業コピーを置く
- 読み書きの前に If-None-Match (ETag) 付き GET で最新化する (304なら再利用)
- 書き込みは `write()` を使い、COMMIT後に DB全体を PUT してから応答する
- PUT は If-Match (新規作成は If-None-Match: *)。412/409 は取り直して再実行 (最大5回)
- 失敗した書き込みのローカルコピーは再利用しない
- `write()` のコールバックは同期・副作用なし (再実行される)
- WAL は使わない。スキーマは PRAGMA user_version で管理し、適用済みマイグレーションは編集しない
- バケットはバージョニング有効、削除時は Retain
- IAM は対象バケットの s3:GetObject / s3:PutObject / s3:ListBucket と、SES の送信のみ

## ルール

- SQL は src/repo/ だけに書く (スキーマ定義の src/db/migrations.ts を除く)。必ずプレースホルダを使う
- フォームには CSRF 対策をする
- 設定値と秘密情報は SSM Parameter Store から渡し、コードやリポジトリに入れない
- ライブラリの API は、インストール済みの版の型定義か公式ドキュメントで確認する
- テストを通すためにテストを弱めない
- AWS へのデプロイ、リソースの作成・削除はしない (利用者が実行する)
