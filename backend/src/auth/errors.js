export class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}
export const forbidden = () => new ApiError(403, 'ACCESS_DENIED', 'This account cannot access this resource.');
