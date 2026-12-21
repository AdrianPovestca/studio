import type { SupabaseClient } from "@supabase/supabase-js";

import {
  createStudioBackup,
  restoreStudioBackup,
  validateStudioBackup
} from "./StudioBackup";

import {
  initializeStudioLibrary,
  listStudioAudioAssets,
  listDrumSampleMappings,
  listPianoSampleMappings
} from "./StudioLibrary";

import {
  repairMissingDrumSampleAssets
} from "./StudioSampleRepair";

import {
  listSamplePacks
} from "./SamplePackManager";

/* =========================================================
   CONFIGURATION
========================================================= */

const BUCKET_NAME = "studio-user-backups";
const BACKUP_FILENAME = "workspace.zip";

const MAX_CLOUD_BACKUP_BYTES = 45 * 1024 * 1024;

const ZIP_STRUCTURE_RESERVE_BYTES = 64 * 1024;
const ZIP_ENTRY_RESERVE_BYTES = 128;

const WORKSPACE_OWNER_KEY =
  "__studio_cloud_workspace_owner__";

const LAST_SYNC_KEY =
  "__studio_cloud_last_sync__";

const WORKSPACE_LOCK_NAME =
  "studio-cloud-workspace-operation";

const LOCAL_DATABASES = [
  "studio-local-library",
  "studio-unified-library",
  "studio-sample-packs",
  "studio-sample-bank",
  "studio-piano-sampler"
];

/*
 * Blob objects are immutable. Once a specific backup Blob
 * has passed complete validation, it is safe to reuse that
 * validation result during the current application session.
 */
const validatedWorkspaceBackups = new WeakSet<Blob>();

/* =========================================================
   INTERNAL HELPERS
========================================================= */

function getBackupPath(userId: string): string {
  const normalizedUserId = userId.trim();

  if (
    !normalizedUserId ||
    normalizedUserId.includes("/") ||
    normalizedUserId.includes("\\")
  ) {
    throw new Error(
      "A valid authenticated user ID is required."
    );
  }

  return `${normalizedUserId}/${BACKUP_FILENAME}`;
}

function formatMegabytes(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(2);
}

function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function getLocalStudioStorageBytes(): number {
  if (typeof localStorage === "undefined") {
    return 0;
  }

  try {
    let totalBytes = 0;

    const keys = Object.keys(localStorage).filter(
      (key) => key.startsWith("studio-")
    );

    for (const key of keys) {
      const value = localStorage.getItem(key) ?? "";

      totalBytes += getUtf8ByteLength(key);
      totalBytes += getUtf8ByteLength(value);
    }

    return totalBytes;
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `Could not inspect local Studio data: ${error.message}`
        : "Could not inspect local Studio data."
    );
  }
}

/**
 * Checks whether a Blob begins with a valid ZIP signature
 * and is within the cloud backup size limit.
 *
 * Complete archive validation is performed separately
 * by validateWorkspaceBackup().
 */
async function validateZipBlob(
  blob: Blob,
  description: string
): Promise<void> {
  if (!blob || blob.size === 0) {
    throw new Error(`${description} is empty.`);
  }

  if (blob.size > MAX_CLOUD_BACKUP_BYTES) {
    throw new Error(
      [
        `${description} is ${formatMegabytes(blob.size)} MB.`,
        `The maximum cloud backup size is ${formatMegabytes(MAX_CLOUD_BACKUP_BYTES)} MB.`,
        "Reduce the size of the imported audio library before continuing."
      ].join("\n")
    );
  }

  const header = new Uint8Array(
    await blob.slice(0, 4).arrayBuffer()
  );

  const hasZipSignature =
    header.length === 4 &&
    header[0] === 0x50 &&
    header[1] === 0x4b &&
    (
      (
        header[2] === 0x03 &&
        header[3] === 0x04
      ) ||
      (
        header[2] === 0x05 &&
        header[3] === 0x06
      ) ||
      (
        header[2] === 0x07 &&
        header[3] === 0x08
      )
    );

  if (!hasZipSignature) {
    throw new Error(
      `${description} is not a valid ZIP archive.`
    );
  }
}

/* =========================================================
   COMPLETE WORKSPACE BACKUP VALIDATION
========================================================= */

/**
 * Validates the complete cloud backup before it can be
 * restored or used to replace an existing workspace.
 *
 * Checks:
 * - Cloud archive size.
 * - ZIP signature.
 * - Studio backup manifest.
 * - Every ZIP entry.
 * - Audio file sizes.
 * - Missing and duplicate audio entries.
 * - Project and Sample Pack metadata.
 *
 * Does not initialize Studio or write local data.
 */
export async function validateWorkspaceBackup(
  backup: Blob
): Promise<void> {
  await validateZipBlob(
    backup,
    "The Studio backup"
  );

  if (validatedWorkspaceBackups.has(backup)) {
    return;
  }

  await validateStudioBackup(backup);

  validatedWorkspaceBackups.add(backup);
}

/* =========================================================
   CROSS-TAB WORKSPACE LOCK
========================================================= */

/**
 * Runs one complete workspace operation under the browser's
 * Web Locks API.
 *
 * Call this around complete operations such as:
 * - clearing and restoring a workspace;
 * - preparing a workspace for another account;
 * - uploading a backup.
 *
 * The caller must not acquire this lock recursively.
 */
export async function runWithWorkspaceLock<T>(
  operation: () => Promise<T>
): Promise<T> {
  if (
    typeof navigator === "undefined" ||
    !navigator.locks
  ) {
    throw new Error(
      [
        "This browser does not support the Web Locks API required for safe multi-tab Studio workspace operations.",
        "",
        "Open Studio in a supported, up-to-date browser and close other Studio tabs before trying again."
      ].join("\n")
    );
  }

  return navigator.locks.request(
    WORKSPACE_LOCK_NAME,
    {
      mode: "exclusive"
    },
    async () => operation()
  );
}

/* =========================================================
   WORKSPACE OWNERSHIP
========================================================= */

export function getLocalWorkspaceOwner(): string | null {
  try {
    return localStorage.getItem(WORKSPACE_OWNER_KEY);
  } catch {
    return null;
  }
}

export function setLocalWorkspaceOwner(
  userId: string | null
): void {
  try {
    if (userId) {
      const normalizedUserId = userId.trim();

      if (
        !normalizedUserId ||
        normalizedUserId.includes("/") ||
        normalizedUserId.includes("\\")
      ) {
        throw new Error(
          "A valid workspace owner ID is required."
        );
      }

      localStorage.setItem(
        WORKSPACE_OWNER_KEY,
        normalizedUserId
      );
    } else {
      localStorage.removeItem(WORKSPACE_OWNER_KEY);
    }
  } catch (error) {
    throw new Error(
      error instanceof Error
        ? `Could not save workspace ownership: ${error.message}`
        : "Could not save workspace ownership."
    );
  }
}

/* =========================================================
   LAST SYNC TIMESTAMP
========================================================= */

export function getLastWorkspaceSync(): string | null {
  try {
    return localStorage.getItem(LAST_SYNC_KEY);
  } catch {
    return null;
  }
}

export function setLastWorkspaceSync(
  value: string | null
): void {
  try {
    if (value) {
      localStorage.setItem(LAST_SYNC_KEY, value);
    } else {
      localStorage.removeItem(LAST_SYNC_KEY);
    }
  } catch (error) {
    console.error(
      "Could not save cloud sync timestamp:",
      error
    );
  }
}

/* =========================================================
   LOCAL WORKSPACE DETECTION
========================================================= */

/**
 * Checks whether this browser currently contains a Studio
 * workspace.
 *
 * This function initializes the library migration before
 * checking IndexedDB assets, mappings and sample packs.
 */
export async function hasLocalStudioWorkspaceData(): Promise<boolean> {
  if (typeof localStorage !== "undefined") {
    try {
      const keys = Object.keys(localStorage).filter(
        (key) => key.startsWith("studio-")
      );

      const projectRegistry =
        localStorage.getItem("studio-projects");

      if (projectRegistry) {
        try {
          const projects = JSON.parse(
            projectRegistry
          ) as unknown;

          if (
            Array.isArray(projects) &&
            projects.length > 0
          ) {
            return true;
          }
        } catch {
          /*
           * Invalid project registry data must not be
           * treated as an empty workspace.
           */
          return true;
        }
      }

      if (
        keys.some(
          (key) => key !== "studio-projects"
        )
      ) {
        return true;
      }
    } catch (error) {
      throw new Error(
        error instanceof Error
          ? `Could not inspect local Studio storage: ${error.message}`
          : "Could not inspect local Studio storage."
      );
    }
  }

  await initializeStudioLibrary();

  const [
    assets,
    drumMappings,
    pianoMappings,
    samplePacks
  ] = await Promise.all([
    listStudioAudioAssets(),
    listDrumSampleMappings(),
    listPianoSampleMappings(),
    listSamplePacks()
  ]);

  return (
    assets.length > 0 ||
    drumMappings.length > 0 ||
    pianoMappings.length > 0 ||
    samplePacks.length > 0
  );
}

/* =========================================================
   CLOUD BACKUP SIZE PREFLIGHT
========================================================= */

/**
 * Estimates the complete ZIP size before creating it.
 *
 * Audio assets are stored without relying on ZIP compression,
 * so their metadata sizes provide a useful early estimate.
 *
 * Project localStorage, mappings, sample packs and archive
 * overhead are included as well.
 */
async function estimateCloudBackupSize(): Promise<{
  estimatedBytes: number;
  audioBytes: number;
  metadataBytes: number;
}> {
  await initializeStudioLibrary();

  const [
    assets,
    drumMappings,
    pianoMappings,
    samplePacks
  ] = await Promise.all([
    listStudioAudioAssets(),
    listDrumSampleMappings(),
    listPianoSampleMappings(),
    listSamplePacks()
  ]);

  let audioBytes = 0;

  for (const asset of assets) {
    if (
      !Number.isSafeInteger(asset.size) ||
      asset.size < 0
    ) {
      throw new Error(
        `The audio asset "${asset.name}" has invalid size metadata. Cloud sync was stopped to protect your workspace.`
      );
    }

    audioBytes += asset.size;

    if (!Number.isSafeInteger(audioBytes)) {
      throw new Error(
        "The total audio library size exceeds the supported calculation range."
      );
    }
  }

  const metadata = JSON.stringify({
    assets,
    drumMappings,
    pianoMappings,
    samplePacks
  });

  if (typeof metadata !== "string") {
    throw new Error(
      "Could not estimate the Studio backup metadata size."
    );
  }

  const localStorageBytes =
    getLocalStudioStorageBytes();

  const metadataBytes =
    getUtf8ByteLength(metadata) +
    localStorageBytes;

  const archiveEntryReserve =
    (assets.length + 4) *
    ZIP_ENTRY_RESERVE_BYTES;

  const estimatedBytes =
    audioBytes +
    metadataBytes +
    ZIP_STRUCTURE_RESERVE_BYTES +
    archiveEntryReserve;

  if (!Number.isSafeInteger(estimatedBytes)) {
    throw new Error(
      "The estimated Studio backup size exceeds the supported calculation range."
    );
  }

  return {
    estimatedBytes,
    audioBytes,
    metadataBytes
  };
}

/* =========================================================
   DOWNLOAD PRIVATE CLOUD BACKUP
========================================================= */

/**
 * Downloads the private backup belonging to one authenticated
 * user.
 *
 * Returns null when that user has not created a cloud backup.
 *
 * The complete archive is validated before it is returned.
 */
export async function downloadWorkspaceBackup(
  supabase: SupabaseClient,
  userId: string
): Promise<Blob | null> {
  const path = getBackupPath(userId);

  const { data: objects, error: listError } =
    await supabase.storage
      .from(BUCKET_NAME)
      .list(userId, {
        limit: 100,
        search: BACKUP_FILENAME
      });

  if (listError) {
    throw new Error(
      `Could not check your private cloud backup: ${listError.message}`
    );
  }

  const backupObject = (objects ?? []).find(
    (object) => object.name === BACKUP_FILENAME
  );

  if (!backupObject) {
    return null;
  }

  /*
   * Reject a known oversized object before downloading it.
   * The downloaded Blob size is checked again afterwards.
   */
  const listedSize = backupObject.metadata?.size;

  if (
    typeof listedSize === "number" &&
    Number.isFinite(listedSize) &&
    listedSize > MAX_CLOUD_BACKUP_BYTES
  ) {
    throw new Error(
      [
        `The cloud backup is ${formatMegabytes(listedSize)} MB.`,
        `The maximum supported cloud backup size is ${formatMegabytes(MAX_CLOUD_BACKUP_BYTES)} MB.`,
        "The backup must be reduced before it can be restored."
      ].join("\n")
    );
  }

  const { data, error } = await supabase.storage
    .from(BUCKET_NAME)
    .download(path);

  if (error) {
    throw new Error(
      `Could not download your Studio backup: ${error.message}`
    );
  }

  if (!data) {
    throw new Error(
      "The cloud backup could not be downloaded."
    );
  }

  /*
   * Validate the complete archive before allowing the
   * caller to use it for a workspace restore.
   */
  await validateWorkspaceBackup(data);

  return data;
}

/* =========================================================
   RESTORE WORKSPACE BACKUP
========================================================= */

/**
 * Restores a downloaded workspace archive into local
 * Studio databases and localStorage.
 *
 * IMPORTANT:
 * The caller must ensure that the current local workspace
 * is empty or has already been cleared before restoration.
 *
 * If restoration fails after writing data, the partial
 * workspace is removed while the caller's workspace lock
 * is still held.
 *
 * Validation failures happen before any local cleanup.
 */
export async function restoreWorkspaceBackup(
  backup: Blob
): Promise<void> {
  /*
   * This must happen before restoration starts.
   * An invalid backup must never trigger local cleanup.
   */
  await validateWorkspaceBackup(backup);

  const file = new File(
    [backup],
    BACKUP_FILENAME,
    {
      type: "application/zip",
      lastModified: Date.now()
    }
  );

  try {
    await restoreStudioBackup(file);
  } catch (restoreError) {
    const originalMessage =
      restoreError instanceof Error
        ? restoreError.message
        : "An unknown restore error occurred.";

    /*
     * Studio may have registered some audio assets before
     * a later restore operation failed.
     *
     * All current AuthGate callers restore only into an
     * empty or explicitly cleared workspace. Remove those
     * partial results so the app cannot open an inconsistent
     * workspace.
     */
    try {
      await clearLocalStudioWorkspace();
    } catch (cleanupError) {
      const cleanupMessage =
        cleanupError instanceof Error
          ? cleanupError.message
          : "Unknown cleanup error.";

      throw new Error(
        [
          `Studio backup restoration failed: ${originalMessage}`,
          "",
          "Studio also encountered a problem while removing partially restored data.",
          cleanupMessage,
          "",
          "Do not continue using this workspace until it has been checked."
        ].join("\n")
      );
    }

    throw new Error(
      [
        `Studio backup restoration failed: ${originalMessage}`,
        "",
        "Partially restored local workspace data was removed.",
        "The original cloud backup was not changed."
      ].join("\n")
    );
  }
}

/* =========================================================
   UPLOAD PRIVATE CLOUD BACKUP
========================================================= */

/**
 * Creates a complete Studio ZIP backup and uploads it to
 * the authenticated user's private Storage folder.
 *
 * The size preflight runs before createStudioBackup(),
 * preventing unnecessarily large ZIP archives from being
 * assembled in memory.
 */
export async function uploadWorkspaceBackup(
  supabase: SupabaseClient,
  userId: string
): Promise<Blob> {
  const path = getBackupPath(userId);

  /*
   * Repair missing drum assets before estimating the backup.
   */
  const repair =
    await repairMissingDrumSampleAssets();

  if (repair.unresolved > 0) {
    throw new Error(
      [
        "Cloud sync was stopped because some Beat Lab mappings still point to missing audio files.",
        "",
        ...repair.warnings
      ].join("\n")
    );
  }

  /*
   * Check the estimated size before allocating the ZIP.
   */
  const estimate =
    await estimateCloudBackupSize();

  if (
    estimate.estimatedBytes >
    MAX_CLOUD_BACKUP_BYTES
  ) {
    throw new Error(
      [
        "Cloud sync was stopped before creating the ZIP archive.",
        "",
        `Estimated backup size: ${formatMegabytes(estimate.estimatedBytes)} MB.`,
        `Audio library: ${formatMegabytes(estimate.audioBytes)} MB.`,
        `Metadata and project data: ${formatMegabytes(estimate.metadataBytes)} MB.`,
        `Cloud backup limit: ${formatMegabytes(MAX_CLOUD_BACKUP_BYTES)} MB.`,
        "",
        "Reduce the size of the imported audio library or remove unnecessary audio assets before syncing."
      ].join("\n")
    );
  }

  /*
   * The preflight passed. Create the actual archive.
   */
  const backup = await createStudioBackup();

  /*
   * Validate the complete generated archive.
   * The estimate is intentionally not treated as exact.
   *
   * This also marks the immutable Blob as validated so
   * sign-out recovery can safely reuse it in this session.
   */
  await validateWorkspaceBackup(backup);

  const { error } = await supabase.storage
    .from(BUCKET_NAME)
    .upload(path, backup, {
      cacheControl: "0",
      contentType: "application/zip",
      upsert: true
    });

  if (error) {
    throw new Error(
      `Could not upload your private Studio backup: ${error.message}`
    );
  }

  return backup;
}

/* =========================================================
   INDEXEDDB DELETION
========================================================= */

/**
 * Deletes an IndexedDB database.
 *
 * Important:
 * When a database is blocked by another tab, the deletion
 * request remains pending. We deliberately do not reject the
 * Promise on "blocked", because the browser may still perform
 * the deletion later when that tab releases its connection.
 *
 * Keeping the operation pending prevents the application
 * from assuming deletion was cancelled when it was not.
 */
function deleteIndexedDatabase(
  databaseName: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const request =
      indexedDB.deleteDatabase(databaseName);

    request.onsuccess = () => {
      resolve();
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(
            `Could not clear IndexedDB database "${databaseName}".`
          )
      );
    };

    request.onblocked = () => {
      console.warn(
        `Deletion of "${databaseName}" is waiting for another Studio tab to close its database connection.`
      );
    };
  });
}

/* =========================================================
   CLEAR LOCAL STUDIO WORKSPACE
========================================================= */

/**
 * Removes local Studio databases and Studio localStorage data.
 *
 * Supabase authentication data and workspace ownership
 * markers are not touched.
 *
 * Run this operation inside runWithWorkspaceLock()
 * when coordinating account changes across multiple tabs.
 */
export async function clearLocalStudioWorkspace(): Promise<void> {
  if (typeof indexedDB === "undefined") {
    throw new Error(
      "This browser does not support IndexedDB."
    );
  }

  /*
   * Delete databases sequentially.
   *
   * If another tab blocks a deletion, this operation waits
   * for that connection to close before continuing.
   */
  for (const databaseName of LOCAL_DATABASES) {
    await deleteIndexedDatabase(databaseName);
  }

  /*
   * Remove local Studio data only after all database
   * deletion requests have completed successfully.
   */
  if (typeof localStorage !== "undefined") {
    try {
      const keysToRemove = Object.keys(
        localStorage
      ).filter(
        (key) => key.startsWith("studio-")
      );

      for (const key of keysToRemove) {
        localStorage.removeItem(key);
      }
    } catch (error) {
      throw new Error(
        error instanceof Error
          ? `Studio databases were cleared, but local project data could not be fully removed: ${error.message}`
          : "Studio databases were cleared, but local project data could not be fully removed."
      );
    }
  }
}