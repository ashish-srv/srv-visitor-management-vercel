// Leave headroom below Vercel's request limit for JSON and base64 overhead.
// A detailed 640px Safari PNG can exceed 2 MB even after resizing.
export const VISITOR_PHOTO_BODY_LIMIT = 2500000;
export const VISITOR_PHOTO_DATA_LIMIT = 2400000;

export function requestBodyLimit(path) {
  const normalized = path.replace(/\/+$/, '');
  if (normalized === '/api/public/photos') return VISITOR_PHOTO_BODY_LIMIT;
  if (normalized === '/api/admin/people/photo') return 800000;
  if (normalized.startsWith('/api/admin/hosts/import')) return 3000000;
  return 100000;
}
