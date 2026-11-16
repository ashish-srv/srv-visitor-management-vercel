const driveFiles = 'www.googleapis.com/drive/v3/files';
const folderType = 'application/vnd.google-apps.folder';
const maxPhotosPerRun = 20;

async function reserveFolder(db, drive, parentId, name) {
  const { rows: [existing] } = await db.query(
    'SELECT drive_id, ready FROM guest_photo_folders WHERE parent_id=$1 AND name=$2',
    [parentId, name]
  );
  if (existing) return existing;

  // Save Google's assigned ID before creating the folder. Parallel workers and
  // retries after a lost response then use the same Drive ID.
  const { ids } = await drive(driveFiles + '/generateIds?count=1&space=drive');
  if (!ids?.[0]) throw new Error('Google Drive did not allocate a folder ID.');
  const { rows: [folder] } = await db.query(
    `INSERT INTO guest_photo_folders (parent_id, name, drive_id) VALUES ($1, $2, $3)
     ON CONFLICT (parent_id, name) DO UPDATE SET name=EXCLUDED.name
     RETURNING drive_id, ready`,
    [parentId, name, ids[0]]
  );
  return folder;
}

async function ensureFolder(db, drive, parentId, name) {
  const { drive_id: id, ready } = await reserveFolder(db, drive, parentId, name);
  if (ready) return id;

  try {
    await drive(driveFiles + '?fields=id', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, name, mimeType: folderType, parents: [parentId] })
    });
  } catch (error) {
    if (error.providerStatus !== 409) throw error;
  }

  await db.query('UPDATE guest_photo_folders SET ready=true WHERE parent_id=$1 AND name=$2', [parentId, name]);
  return id;
}

async function movePhoto(drive, fileId, oldParent, newParent) {
  const file = driveFiles + '/' + encodeURIComponent(fileId);
  const query = new URLSearchParams({ addParents: newParent, removeParents: oldParent, fields: 'id' });
  try {
    await drive(file + '?' + query, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: '{}'
    });
  } catch (error) {
    // A previous attempt may have moved the photo before its response was lost.
    const metadata = await drive(file + '?fields=parents');
    if (!metadata.parents?.includes(newParent)) throw error;
  }
}

export async function fileConfirmedGuestPhotos(db, openDrive) {
  // Each run handles one India calendar date. The short lease leaves work
  // eligible for the next app or recovery-worker call if this invocation stops.
  const { rows: photos } = await db.query(
    `WITH next_day AS (
       SELECT (v.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day
       FROM visitor_uploads u JOIN visits v ON v.id=u.visit_id
       WHERE u.filing_pending AND (u.filing_retry_after IS NULL OR u.filing_retry_after<=now())
       ORDER BY u.created_at LIMIT 1
     ), batch AS (
       SELECT u.id, u.file_id, to_char(d.day, 'YYYY-MM-DD') AS date_folder
       FROM visitor_uploads u
       JOIN visits v ON v.id=u.visit_id
       JOIN next_day d ON (v.created_at AT TIME ZONE 'Asia/Kolkata')::date=d.day
       WHERE u.filing_pending AND (u.filing_retry_after IS NULL OR u.filing_retry_after<=now())
       ORDER BY u.created_at LIMIT $1 FOR UPDATE OF u SKIP LOCKED
     )
     UPDATE visitor_uploads u SET filing_retry_after=now()+interval '45 seconds'
     FROM batch WHERE u.id=batch.id RETURNING batch.*`,
    [maxPhotosPerRun]
  );
  if (!photos.length) return { filed: 0 };

  const storage = await openDrive();
  if (!storage) return { filed: 0 };
  const deadline = AbortSignal.timeout(20000);
  const drive = (path, options) => storage.request(path, { ...options, signal: deadline });
  const guestFolder = await ensureFolder(db, drive, storage.rootId, 'Guest Photo');
  const dateFolder = await ensureFolder(db, drive, guestFolder, photos[0].date_folder);
  let filed = 0;

  for (let offset = 0; offset < photos.length && !deadline.aborted; offset += 5) {
    const results = await Promise.allSettled(
      photos.slice(offset, offset + 5).map(async photo => {
        await movePhoto(drive, photo.file_id, storage.rootId, dateFolder);
        return photo.id;
      })
    );
    const moved = results.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
    if (moved.length) {
      await db.query(
        'UPDATE visitor_uploads SET filing_pending=false, filing_retry_after=null WHERE id=ANY($1::uuid[])',
        [moved]
      );
      filed += moved.length;
    }
  }
  return { filed };
}
