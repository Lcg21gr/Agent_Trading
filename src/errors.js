export class ApiError extends Error {
  constructor(code, status) {
    super(code);
    this.code = code;
    this.status = status;
  }
}

export function requireValue(condition, code, status = 400) {
  if (!condition) throw new ApiError(code, status);
}
