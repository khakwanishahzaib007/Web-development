export class HttpError extends Error {
  constructor(status, message, fields) {
    super(message);
    this.status = status;
    this.fields = fields;
  }
}
export const badRequest = (message, fields) => new HttpError(400, message, fields);
export const forbidden = () => new HttpError(403, 'Your role does not have access to this.');
export const notFound = (thing) => new HttpError(404, `${thing} not found.`);
export const conflict = (message) => new HttpError(409, message);
