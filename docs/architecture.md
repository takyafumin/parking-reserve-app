# システム構成

AWS Lambda上のWebアプリ。データはSQLiteで持ち、DBファイルをS3に保存する。

## 全体図

```mermaid
flowchart LR
  B[ブラウザ] --> G[API Gateway HTTP API]
  G --> L["Lambda (Hono + node:sqlite)"]
  L <-->|"GET / PUT app.db"| S[("S3 (バージョニング有効)")]
  L -->|"ログインリンク・通知"| M[Amazon SES]
```

## 技術スタック

| 領域 | 採用 |
| --- | --- |
| 言語 | TypeScript (strict, ESM) |
| ランタイム | Node.js 24 / arm64 |
| Web | Hono + Hono JSX (SSR)、htmxは必要な場合のみ |
| DB | node:sqlite (DatabaseSync) + 素のSQL |
| 入力検証 | Zod |
| IaC | Serverless Framework v4 (ap-northeast-1) |
| メール | Amazon SES (ローカルはコンソール出力) |
| テスト・整形 | Vitest + Biome |

## ディレクトリと責務

依存の向きは routes → repo → db。

| パス | 責務 |
| --- | --- |
| src/lambda.ts | Lambdaの入口 |
| src/local.ts | ローカル起動 |
| src/app.ts | ミドルウェアとルート登録 |
| src/routes/ | 機能ごとのHTTP処理 |
| src/views/ | 画面 (Hono JSX) |
| src/repo/ | SQL。ここ以外に書かない |
| src/date.ts | 日付の扱い (日本時間) |
| src/config.ts | 環境変数からの設定 |
| src/db/store.ts | S3との同期。`read()` / `write()` を公開 |
| src/db/storage*.ts | 保存先の差し替え (S3 / ローカルファイル) |
| src/db/migrations.ts | `PRAGMA user_version` によるスキーマ管理 |
| src/mail/ | メール送信。`write()` の外から呼ぶ |
| scripts/emulator/ | AWS Emulator (Docker) に対する確認。`npm run check:emulator` |

## 永続化

- 正本はS3の1ファイル。Lambdaは `/tmp` の作業コピーを使う
- アクセス前に `If-None-Match` (ETag) 付きGETで最新化する (304なら再利用)
- 書き込みはCOMMIT後にDB全体をPUTし、成功してから応答する
- PUTは `If-Match` (新規作成は `If-None-Match: *`)。412/409は取り直して再実行 (最大5回)
- SDKの再送で、保存できたのに412が返ることがある。書き込みごとに `PRAGMA application_id` へ乱数を入れ、取り直したDBが送った内容と一致すれば保存済みとする
- 失敗した書き込みのローカルコピーは再利用しない
- `write()` のコールバックは同期・副作用なし (再実行されるため)
- WALは使わない。適用済みマイグレーションは編集しない

## セキュリティ

- ログイン画面以外の全ルートに認証と役割の確認をかける
- 認証の後に利用停止や役割変更が入ることがあるため、ログイン後の操作は `writeAs()` を通し、`write()` の中でセッション・利用者・役割を読み直す
- 認証はメールリンク。トークンはハッシュで保存し、セッションはHttpOnly・Secure・SameSiteのCookie
- フォームにはCSRF対策をする
- S3はパブリックアクセスをすべてブロックする
- 秘密情報はSSM Parameter Storeに置き、リポジトリに入れない
- IAMは対象バケットの GetObject / PutObject / ListBucket と、SESの送信のみ
- バケットは削除時も保持する (Retain)。旧バージョンは30日で失効

## 想定する規模と限界

- DBは数十MB以下、書き込みが同時に集中しない用途 (設計上の見積もりで未計測)
- 超える場合はDynamoDBなどへ移行する。影響を `src/repo/` と `src/db/` に閉じ込める
