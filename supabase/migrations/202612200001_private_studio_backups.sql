-- =========================================================
-- STUDIO: PRIVATE USER BACKUPS
-- Each authenticated user can access only:
-- <auth.uid()>/workspace.zip
-- =========================================================

-- Create or enforce the private backup bucket.
INSERT INTO storage.buckets (
  id,
  name,
  public,
  allowed_mime_types
)
VALUES (
  'studio-user-backups',
  'studio-user-backups',
  false,
  ARRAY['application/zip']
)
ON CONFLICT (id)
DO UPDATE SET
  public = false,
  allowed_mime_types = EXCLUDED.allowed_mime_types;


-- Remove previous policy definitions.
DROP POLICY IF EXISTS
  "Studio users read their own backup"
ON storage.objects;

DROP POLICY IF EXISTS
  "Studio users upload their own backup"
ON storage.objects;

DROP POLICY IF EXISTS
  "Studio users update their own backup"
ON storage.objects;

DROP POLICY IF EXISTS
  "Studio users delete their own backup"
ON storage.objects;


-- =========================================================
-- SELECT
-- A user can read only their own workspace.zip.
-- =========================================================

CREATE POLICY
  "Studio users read their own backup"
ON storage.objects
FOR SELECT
TO authenticated
USING (
  bucket_id = 'studio-user-backups'
  AND name = (
    (SELECT auth.uid()::text) || '/workspace.zip'
  )
);


-- =========================================================
-- INSERT
-- A user can upload only their own workspace.zip.
-- =========================================================

CREATE POLICY
  "Studio users upload their own backup"
ON storage.objects
FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'studio-user-backups'
  AND name = (
    (SELECT auth.uid()::text) || '/workspace.zip'
  )
);


-- =========================================================
-- UPDATE
-- A user can replace only their own workspace.zip.
-- =========================================================

CREATE POLICY
  "Studio users update their own backup"
ON storage.objects
FOR UPDATE
TO authenticated
USING (
  bucket_id = 'studio-user-backups'
  AND name = (
    (SELECT auth.uid()::text) || '/workspace.zip'
  )
)
WITH CHECK (
  bucket_id = 'studio-user-backups'
  AND name = (
    (SELECT auth.uid()::text) || '/workspace.zip'
  )
);


-- =========================================================
-- DELETE
-- A user can delete only their own workspace.zip.
-- =========================================================

CREATE POLICY
  "Studio users delete their own backup"
ON storage.objects
FOR DELETE
TO authenticated
USING (
  bucket_id = 'studio-user-backups'
  AND name = (
    (SELECT auth.uid()::text) || '/workspace.zip'
  )
);