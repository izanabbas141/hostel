export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields: Record<string, string> | undefined;
  constructor(message: string, status = 400, code = 'invalid', fields?: Record<string, string>) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}
export const fail = (message: string, status = 400, code?: string): never => {
  throw new AppError(message, status, code);
};
