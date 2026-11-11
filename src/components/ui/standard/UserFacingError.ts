export class UserFacingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UserFacingError';
  }
}

export function userFacingMessage(reason: unknown, fallback: string) {
  return reason instanceof UserFacingError && reason.message.trim() ? reason.message : fallback;
}
