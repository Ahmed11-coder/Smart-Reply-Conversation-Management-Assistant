export function httpError(status, publicMessage, code) {
  const error = new Error(publicMessage);
  error.status = status;
  error.publicMessage = publicMessage;
  error.code = code || 'REQUEST_ERROR';
  return error;
}
