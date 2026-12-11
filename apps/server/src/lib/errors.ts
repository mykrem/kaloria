export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new HttpError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Bejelentkezés szükséges.') =>
  new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'Nincs jogosultságod ehhez.') => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Nem található.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string) => new HttpError(409, 'conflict', message);
export const tooMany = (message: string) => new HttpError(429, 'too_many_requests', message);
