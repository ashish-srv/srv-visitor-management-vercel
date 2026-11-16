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


export async function fetchWithConnectionError(url, options) {
  try {
    return await fetch(url, options);
  } catch (cause) {
    throw new Error('The connection to the app was interrupted. Please check your internet connection and try again.', {cause});
  }
}
