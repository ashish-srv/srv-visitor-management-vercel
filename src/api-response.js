function responseError(status) {
  if (status === 413) return 'The upload is too large. Please take or choose the photo again.';
  if (status === 504 || status === 408) return 'The request timed out. Please try again.';
  if (status === 502 || status === 503) return 'The service is temporarily unavailable. Please try again shortly.';
  return `The server could not complete the request (HTTP ${status}). Please try again.`;
}

export async function readApiResponse(response) {
  let data;
  try { data = await response.json(); } catch { /* Hosting errors may be plain text or HTML. */ }
  if (!response.ok || data === undefined || data === null) {
    const error = new Error(typeof data?.error === 'string' ? data.error : responseError(response.status));
    error.status = response.status;
    throw error;
  }
  return data;
}


function registrationPath(url, options) {
  if (typeof url !== 'string' || (options.method || 'GET').toUpperCase() !== 'POST' || typeof options.body !== 'string' || options.signal?.aborted) return '';
  const base = new URL(globalThis.location?.href || 'https://same-origin.invalid/');
  const target = new URL(url, base);
  if (target.origin !== base.origin) return '';
  return ['/api/public/photos/prepare', '/api/public/photos', '/api/public/visits', '/api/admin/register'].includes(target.pathname) ? target.pathname : '';
}

function photoGrantWithXhr(url, options) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => options.signal?.removeEventListener('abort', abort);
    const failed = () => { cleanup(); reject(new TypeError('Photo preparation connection failed.')); };
    xhr.open('POST', url, true);
    xhr.timeout = 20000;
    xhr.withCredentials = options.credentials !== 'omit';
    new Headers(options.headers).forEach((value, name) => xhr.setRequestHeader(name, value));
    xhr.onload = () => {
      cleanup();
      if (!xhr.status) { failed(); return; }
      resolve(new Response(xhr.status === 204 ? null : xhr.responseText, {
        status: xhr.status,
        headers: {'content-type': xhr.getResponseHeader('content-type') || 'application/json'}
      }));
    };
    xhr.onerror = failed;
    xhr.ontimeout = failed;
    xhr.onabort = failed;
    options.signal?.addEventListener('abort', abort, {once: true});
    if (options.signal?.aborted) { failed(); return; }
    xhr.send(options.body);
  });
}

export async function fetchWithConnectionError(url, options = {}) {
  const path = registrationPath(url, options);
  const retryable = path === '/api/public/photos/prepare';
  const controller = path ? new AbortController() : null;
  const abort = () => controller?.abort(options.signal?.reason);
  let timedOut = false;
  const timer = controller ? setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 45000) : null;
  options.signal?.addEventListener('abort', abort, {once:true});
  try {
    const requestOptions = path ? {...options, signal:controller.signal, cache:'no-store'} : options;
    const response = await fetch(url, requestOptions);
    if (!path) return response;
    // Include reading the response body in the deadline. Safari can lose the connection here too.
    const text = await response.text();
    return new Response(response.status === 204 ? null : text, {
      status:response.status, statusText:response.statusText, headers:response.headers
    });
  } catch (cause) {
    // This endpoint only issues permission; repeating it uploads no photo and creates no visit.
    if (retryable && !options.signal?.aborted && typeof globalThis.XMLHttpRequest === 'function') {
      await new Promise(resolve => setTimeout(resolve, 250));
      try { return await photoGrantWithXhr(url, options); } catch { /* Return the network error below. */ }
    }
    const message = timedOut
      ? 'The request timed out. Your details are still in this form. Please retry.'
      : 'The connection to the app was interrupted. Please check your internet connection and try again.';
    const error = new Error(message, {cause});
    error.code = timedOut ? 'request_timeout' : 'connection_interrupted';
    throw error;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
  }
}
