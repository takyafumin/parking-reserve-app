import { Layout } from "./layout";

export function errorPage(message: string) {
  return (
    <Layout title="処理できませんでした" error={message}>
      <p>
        <a href="/">最初の画面に戻る</a>
      </p>
    </Layout>
  );
}
