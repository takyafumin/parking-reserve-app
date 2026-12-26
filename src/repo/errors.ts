/** 利用者にそのまま見せるエラー。write() の中で投げると保存しない。 */
export class DomainError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 = 409,
  ) {
    super(message);
    this.name = "DomainError";
  }
}
