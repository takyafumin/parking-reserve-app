export interface Config {
  /** メールのリンクに使う公開URL (末尾の / なし) */
  appUrl: string;
  /** 最初の管理者 */
  adminEmail: string;
}

export function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`環境変数 ${name} が設定されていません`);
  return value;
}

export function toConfig(appUrl: string, adminEmail: string): Config {
  return { appUrl: appUrl.replace(/\/+$/, ""), adminEmail: adminEmail.trim().toLowerCase() };
}
