# parking-reserve-app

マンション駐車場の一時利用予約アプリ。機能は [docs/spec.md](docs/spec.md)、構成は [docs/architecture.md](docs/architecture.md)。

## ローカルで動かす

AWS は不要です。Node.js 24 を使います (`mise install`)。

```bash
npm ci
```

```bash
npm run dev
```

http://localhost:3000 を開き、`admin@example.com` でログインします。ログイン用のリンクなどのメールは、送らずにターミナルへ表示します。データは `data/app.db` に保存します。

| 環境変数 | 既定値 |
| --- | --- |
| `PORT` | `3000` |
| `ADMIN_EMAIL` | `admin@example.com` |
| `DB_FILE` | `data/app.db` |

確認は `npm run check` (型検査・lint・テスト) です。

## AWS Emulator で確認する (任意)

[AWS Emulator](https://docs.aws.amazon.com/emulator/latest/userguide/getting-started-docker.html) に対して、AWS SDK を使う部分を確認します。Docker が必要です。AWS のアカウントと認証情報は使いません。

```bash
npm run check:emulator
```

初回はイメージを作るためにダウンロードが発生します (作成後のサイズは約2.2GB)。コンテナは 127.0.0.1 だけで待ち受け、利用データの送信はオフにし、終了時に削除します。ポート 9297 が使用中の場合は `EMULATOR_PORT` で変えてください。イメージを消すには `docker rmi parking-aws-emulator` を実行します。

| 確認すること | 確認できないこと |
| --- | --- |
| S3 の条件付き読み書きと同時書き込み | IAM の権限 (AWS と同じようには評価されない) |
| 未検証アドレスからの SES 送信の拒否 | メール送信の成功と到達 |
| Lambda の入口から S3・SES までの呼び出し | API Gateway、SSM、CloudFormation、デプロイ |

エミュレータは本物の AWS と一致するとは限りません。macOS で確認しています。

## 初回設定

以下は `prod` ステージの例です。AWS の認証情報と AWS CLI を用意してください。

### 1. Serverless Framework

v4 はログインかライセンスキーが必要です。利用条件と料金は公式サイトで確認してください。

```bash
npx serverless login
```

### 2. SES (ap-northeast-1)

送信元アドレス (またはドメイン) を検証します。届いた確認メールのリンクを開いてください。

```bash
aws sesv2 create-email-identity --region ap-northeast-1 --email-identity 送信元アドレス
```

新しいアカウントの SES はサンドボックスで、**検証済みのアドレスにしか送れません**。入居者に届けるには、SES コンソールから本番アクセスを申請してください。承認前に試す場合は、宛先も同じコマンドで検証します。

### 3. SSM Parameter Store

```bash
aws ssm put-parameter --region ap-northeast-1 --type String --name /parking-reserve-app/prod/mail-from --value 送信元アドレス
```

```bash
aws ssm put-parameter --region ap-northeast-1 --type String --name /parking-reserve-app/prod/admin-email --value 最初の管理者のアドレス
```

値はデプロイ時に読み込み、Lambda の環境変数に設定します。変えた場合は再デプロイしてください。Lambda の設定を閲覧できる人には値が見えるため、パスワードのような秘密情報はこの方法で渡さないでください (現状のアプリには秘密情報はありません)。

## デプロイ

```bash
npx serverless deploy --stage prod
```

表示された URL を開き、最初の管理者のアドレスでログインします。続けて次を設定します。

1. 「区画」で一時貸しする区画を「空き」にする (最初はすべて「期間契約あり」)
2. 「利用者」で入居者とオーナーを登録する

## 運用

- ログ: `npx serverless logs -f app --stage prod` (30日保持)。メール送信の失敗はここに残ります
- バックアップ: S3 のバージョニングで、上書き前の DB が30日残ります

DB を以前の状態に戻す場合は、バージョンを調べてコピーします。戻した時点より後の変更は画面から消えます。バケット名はスタックの出力 `DbBucketName` です (`npx serverless info --verbose --stage prod`)。

```bash
aws s3api list-object-versions --bucket バケット名 --prefix app.db
```

```bash
aws s3api copy-object --bucket バケット名 --key app.db --copy-source "バケット名/app.db?versionId=バージョンID"
```

## 削除

```bash
npx serverless remove --stage prod
```

**DB のバケットは残ります** (Retain)。再デプロイすると新しい空のバケットが作られるので、データを引き継ぐ場合は古いバケットの `app.db` をコピーしてください。

完全に消す場合は、次も削除します。データは元に戻せません。

- DB のバケット。全バージョンと削除マーカーを空にしてから削除する (S3 コンソールの「空にする」→「削除」)
- SSM の2つのパラメータ
- SES の検証済み ID (ほかで使っていなければ)
- Serverless Framework が作るデプロイ用バケット (ほかのサービスで使っていなければ)

## 制限

- DB 全体を毎回 S3 に書くため、DB は数十MB以下で、書き込みが集中しない使い方を想定しています (未計測)
- 画面の表示は同じですが、登録済みアドレスへのログイン要求は応答が遅くなるため、時間を測ると登録の有無を推測できます
