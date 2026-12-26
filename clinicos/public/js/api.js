export class ApiError extends Error {
  constructor(message, status, fields, code) { super(message); this.status = status; this.fields = fields; this.code = code; }
}
let onSignedOut = () => {};
let onSetupRequired = () => {};
export const whenSetupRequired = (fn) => { onSetupRequired = fn; };
export const whenSignedOut = (fn) => { onSignedOut = fn; };

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`/api${path}`, {
      method, headers: method === 'GET' ? {} : { 'Content-Type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new ApiError('Could not reach the server. Check your connection and try again.', 0);
  }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => null);
  if (res.ok && data) return data;
  if (res.status === 401 && (!path.startsWith('/auth/') || path === '/auth/password' || path.startsWith('/auth/two-factor'))) onSignedOut();
  if (data?.error?.code === 'two_factor_required') onSetupRequired();
  throw new ApiError(data?.error?.message ?? 'Something went wrong. Try again.', res.status, data?.error?.fields, data?.error?.code);
}
const query = (params) => {
  const clean = Object.entries(params ?? {}).filter(([, v]) => v !== undefined && v !== null && v !== '');
  return clean.length ? `?${new URLSearchParams(clean)}` : '';
};
export const api = {
  get: (path, params) => call('GET', path + query(params)),
  post: (path, body) => call('POST', path, body),
  put: (path, body) => call('PUT', path, body),
};
