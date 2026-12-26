#!/bin/sh
# AWS Emulator を起動して check.ts を実行し、終わったら停止する。本物の AWS には接続しない
set -eu
cd "$(dirname "$0")/../.."

port="${EMULATOR_PORT:-9297}"
image=parking-aws-emulator
name="parking-aws-emulator-$$"
# 認証情報と証明書の出力先。~/.aws には書かない
home="$(cd "$(mktemp -d /tmp/parking-emulator.XXXXXX)" && pwd -P)"

cleanup() {
  docker rm -f "$name" >/dev/null 2>&1 || true
  rm -rf "$home"
}
trap cleanup EXIT
trap 'exit 1' INT TERM

docker build -q -t "$image" scripts/emulator >/dev/null
docker run -d --name "$name" --user "$(id -u):$(id -g)" --memory=2g --memory-swap=2g \
  -p "127.0.0.1:$port:$port" -e HOME="$home" -e EMULATOR_TELEMETRY=off -v "$home:$home" \
  "$image" -p "$port" >/dev/null

aws_dir="$home/.aws/emulator/$port"
# localhost にすると SDK がバケット名をホスト名に入れるため、IP アドレスを使う
endpoint="https://127.0.0.1:$port"

tries=0
until curl -fs --cacert "$aws_dir/ca.pem" "$endpoint/__admin/health" >/dev/null 2>&1; do
  tries=$((tries + 1))
  if [ "$tries" -ge 60 ]; then
    echo "エミュレータが起動しません" >&2
    docker logs "$name" >&2
    exit 1
  fi
  sleep 1
done

env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN -u AWS_PROFILE \
  -u AWS_ENDPOINT_URL_S3 -u AWS_ENDPOINT_URL_SESV2 \
  AWS_ENDPOINT_URL="$endpoint" \
  AWS_SHARED_CREDENTIALS_FILE="$aws_dir/emulator_credentials" \
  AWS_CONFIG_FILE="$aws_dir/config" \
  AWS_EC2_METADATA_DISABLED=true \
  AWS_REGION=us-east-1 \
  NODE_EXTRA_CA_CERTS="$aws_dir/ca.pem" \
  tsx scripts/emulator/check.ts
