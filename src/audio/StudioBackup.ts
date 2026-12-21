/* =========================================================
   STUDIO — BACKUP & RESTORE

   Exports and restores:
   - Audio assets
   - Beat Lab mappings
   - Piano Sampler mappings
   - Sample Packs
   - Projects
   - Project-local storage

   Restore process:
   PASS 1: Validate the complete archive without writing data.
   PASS 2: Initialize Studio and restore validated audio.
   PASS 3: Restore mappings, Sample Packs and project data.
========================================================= */

import {
  Zip,
  ZipPassThrough,
  Unzip,
  UnzipInflate,
  strFromU8,
  strToU8
} from "fflate";

import {
  getStudioAudioBlob,
  initializeStudioLibrary,
  listStudioAudioAssets,
  listDrumSampleMappings,
  listPianoSampleMappings,
  registerStudioAudioAsset,
  registerDrumSample,
  registerPianoSample
} from "./StudioLibrary";

import type {
  StudioAudioAsset,
  StudioDrumSampleMapping,
  StudioPianoSampleMapping
} from "./StudioLibrary";

import {
  listSamplePacks
} from "./SamplePackManager";

import type {
  SampleCategory,
  SamplePackRecord
} from "./SamplePackManager";

/* =========================================================
   PUBLIC TYPES
========================================================= */

export type StudioBackupProgress = {
  phase: "export" | "restore";
  message: string;
  current: number;
  total: number;
  percent: number;
};

export interface StudioBackupRestoreResult {
  assetsRegistered: number;
  newAssets: number;
  reusedAssets: number;

  drumMappings: number;
  pianoMappings: number;

  samplePacks: number;

  projectsAdded: number;
  projectDataKeysAdded: number;

  warnings: string[];
}

type LocalStorageBackupEntry = {
  key: string;
  value: string;
};

type BackupAsset = StudioAudioAsset & {
  path: string;
};

type StudioBackupManifest = {
  format: "studio-backup";
  version: 1;
  createdAt: string;

  assets: BackupAsset[];

  drumMappings: StudioDrumSampleMapping[];
  pianoMappings: StudioPianoSampleMapping[];

  samplePacks: SamplePackRecord[];

  localStorage: LocalStorageBackupEntry[];
};

type ArchivePassMode = "validate" | "restore";

type ArchivePassResult = {
  manifest: StudioBackupManifest;
  assetIdMap: Map<string, string>;

  registered: number;
  created: number;
  reused: number;

  totalAudioBytes: number;
};

/* =========================================================
   CONSTANTS
========================================================= */

const BACKUP_FORMAT = "studio-backup";
const BACKUP_VERSION = 1;

const MANIFEST_PATH = "manifest.json";

const PACK_DATABASE_NAME = "studio-sample-packs";
const PACK_DATABASE_VERSION = 1;
const PACK_STORE_NAME = "packs";

const MAX_BACKUP_ARCHIVE_BYTES = 3_500_000_000;
const MAX_BACKUP_AUDIO_BYTES = 3_000_000_000;
const MAX_SINGLE_ASSET_BYTES = 512 * 1024 * 1024;

const MAX_BACKUP_ASSETS = 10_000;
const MAX_ARCHIVE_ENTRIES = 10_100;
const MAX_MANIFEST_BYTES = 64 * 1024 * 1024;

const MAX_LOCAL_STORAGE_ENTRIES = 10_000;
const MAX_SAMPLE_PACKS = 10_000;
const MAX_SAMPLE_PACK_ITEMS = 2_000;
const MAX_TOTAL_SAMPLE_PACK_ITEMS = 100_000;

const MAX_STORAGE_KEY_LENGTH = 1_024;
const MAX_STORAGE_VALUE_BYTES = 64 * 1024 * 1024;

const PROJECT_REGISTRY_KEY = "studio-projects";

const VALID_SAMPLE_CATEGORIES = new Set<SampleCategory>([
  "Drums",
  "Bass",
  "Keys",
  "Synths",
  "Guitars",
  "Vocals",
  "Loops",
  "FX",
  "Unsorted"
]);

/* =========================================================
   GENERAL HELPERS
========================================================= */

function isRecord(
  value: unknown
): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function toError(value: unknown): Error {
  if (value instanceof Error) {
    return value;
  }

  return new Error(
    typeof value === "string"
      ? value
      : "An unknown backup error occurred."
  );
}

function reportProgress(
  callback:
    | ((progress: StudioBackupProgress) => void)
    | undefined,
  progress: StudioBackupProgress
): void {
  try {
    callback?.(progress);
  } catch (error) {
    console.warn(
      "Backup progress callback failed:",
      error
    );
  }
}

function clampPercent(
  current: number,
  total: number
): number {
  if (total <= 0) {
    return 0;
  }

  return Math.max(
    0,
    Math.min(
      100,
      Math.round((current / total) * 100)
    )
  );
}

function isNonEmptyString(
  value: unknown,
  maxLength = 2_000
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0 &&
    value.length <= maxLength
  );
}

function isSafeNonNegativeInteger(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0
  );
}

function isValidVelocityRange(
  minimum: unknown,
  maximum: unknown
): boolean {
  return (
    typeof minimum === "number" &&
    typeof maximum === "number" &&
    Number.isInteger(minimum) &&
    Number.isInteger(maximum) &&
    minimum >= 0 &&
    maximum <= 127 &&
    minimum <= maximum
  );
}

function getUtf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function concatenateChunks(
  chunks: Uint8Array[],
  totalBytes: number
): Uint8Array {
  const result = new Uint8Array(totalBytes);

  let offset = 0;

  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return result;
}

/* =========================================================
   PROJECT REGISTRY VALIDATION
========================================================= */

function parseProjectRegistry(
  raw: string | null,
  source: string
): Record<string, unknown>[] {
  if (raw === null || raw === "") {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(
      `${source} contains invalid project registry data.`
    );
  }

  if (!Array.isArray(parsed)) {
    throw new Error(
      `${source} project registry is not a valid array.`
    );
  }

  const projects: Record<string, unknown>[] = [];

  const projectIds = new Set<string>();

  for (const project of parsed) {
    if (
      !isRecord(project) ||
      typeof project.id !== "string" ||
      !project.id.trim()
    ) {
      throw new Error(
        `${source} contains a project without a valid ID.`
      );
    }

    if (projectIds.has(project.id)) {
      throw new Error(
        `${source} contains duplicate project IDs.`
      );
    }

    projectIds.add(project.id);
    projects.push(project);
  }

  return projects;
}

/* =========================================================
   LOCAL STORAGE EXPORT
========================================================= */

function readStudioLocalStorage(): LocalStorageBackupEntry[] {
  if (typeof localStorage === "undefined") {
    throw new Error(
      "Local storage is unavailable. Studio cannot create a complete backup."
    );
  }

  const entries: LocalStorageBackupEntry[] = [];

  try {
    const keys: string[] = [];

    for (
      let index = 0;
      index < localStorage.length;
      index++
    ) {
      const key = localStorage.key(index);

      if (key?.startsWith("studio-")) {
        keys.push(key);
      }
    }

    for (const key of keys) {
      const value = localStorage.getItem(key);

      if (value !== null) {
        entries.push({
          key,
          value
        });
      }
    }
  } catch (error) {
    throw new Error(
      `Could not read Studio project data: ${toError(error).message}`
    );
  }

  return entries;
}

/* =========================================================
   MANIFEST VALIDATION
========================================================= */

function validateManifest(
  value: unknown
): asserts value is StudioBackupManifest {
  if (!isRecord(value)) {
    throw new Error(
      "The selected file does not contain a valid Studio backup manifest."
    );
  }

  if (
    value.format !== BACKUP_FORMAT ||
    value.version !== BACKUP_VERSION
  ) {
    throw new Error(
      "Unsupported Studio backup format or version."
    );
  }

  if (!isNonEmptyString(value.createdAt, 100)) {
    throw new Error(
      "The backup manifest contains an invalid creation date."
    );
  }

  if (
    !Array.isArray(value.assets) ||
    !Array.isArray(value.drumMappings) ||
    !Array.isArray(value.pianoMappings) ||
    !Array.isArray(value.samplePacks) ||
    !Array.isArray(value.localStorage)
  ) {
    throw new Error(
      "The Studio backup manifest is incomplete."
    );
  }

  if (value.assets.length > MAX_BACKUP_ASSETS) {
    throw new Error(
      "The backup contains too many audio assets."
    );
  }

  if (
    value.localStorage.length >
    MAX_LOCAL_STORAGE_ENTRIES
  ) {
    throw new Error(
      "The backup contains too many project storage entries."
    );
  }

  if (value.samplePacks.length > MAX_SAMPLE_PACKS) {
    throw new Error(
      "The backup contains too many Sample Packs."
    );
  }

  const assetIds = new Set<string>();
  const assetPaths = new Set<string>();

  const assetSizes = new Map<string, number>();

  let declaredAudioBytes = 0;

  /* -------------------------
     AUDIO ASSETS
  ------------------------- */

  for (const asset of value.assets) {
    if (
      !isRecord(asset) ||
      !isNonEmptyString(asset.id, 256) ||
      !isNonEmptyString(asset.name, 500) ||
      typeof asset.type !== "string" ||
      asset.type.length > 255 ||
      !isSafeNonNegativeInteger(asset.size) ||
      typeof asset.category !== "string" ||
      asset.category.length > 100 ||
      typeof asset.favorite !== "boolean" ||
      !isNonEmptyString(asset.createdAt, 100) ||
      !isNonEmptyString(asset.path, 100)
    ) {
      throw new Error(
        "The backup contains invalid audio asset metadata."
      );
    }

    if (
      asset.size > MAX_SINGLE_ASSET_BYTES ||
      !/^assets\/\d{6}\.bin$/.test(asset.path)
    ) {
      throw new Error(
        "The backup contains an unsupported audio file entry."
      );
    }

    if (
      assetIds.has(asset.id) ||
      assetPaths.has(asset.path)
    ) {
      throw new Error(
        "The backup contains duplicate audio asset identifiers."
      );
    }

    declaredAudioBytes += asset.size;

    if (
      !Number.isSafeInteger(declaredAudioBytes) ||
      declaredAudioBytes > MAX_BACKUP_AUDIO_BYTES
    ) {
      throw new Error(
        "The backup declares more audio data than Studio supports."
      );
    }

    assetIds.add(asset.id);
    assetPaths.add(asset.path);
    assetSizes.set(asset.id, asset.size);
  }

  /* -------------------------
     BEAT LAB MAPPINGS
  ------------------------- */

  const drumMappingIds = new Set<string>();

  for (const mapping of value.drumMappings) {
    if (
      !isRecord(mapping) ||
      !isNonEmptyString(mapping.id, 256) ||
      !isNonEmptyString(mapping.assetId, 256) ||
      !isNonEmptyString(mapping.name, 500) ||
      typeof mapping.mimeType !== "string" ||
      mapping.mimeType.length > 255 ||
      !isSafeNonNegativeInteger(mapping.size) ||
      !isValidVelocityRange(
        mapping.velocityMin,
        mapping.velocityMax
      ) ||
      !isNonEmptyString(mapping.createdAt, 100) ||
      !isNonEmptyString(mapping.contentHash, 256) ||
      !["kick", "snare", "hat"].includes(
        String(mapping.lane)
      )
    ) {
      throw new Error(
        "The backup contains an invalid Beat Lab mapping."
      );
    }

    if (drumMappingIds.has(mapping.id)) {
      throw new Error(
        "The backup contains duplicate Beat Lab mapping IDs."
      );
    }

    drumMappingIds.add(mapping.id);

    if (!assetIds.has(mapping.assetId)) {
      throw new Error(
        `Beat Lab mapping "${mapping.name}" refers to an audio asset that is not present in the backup.`
      );
    }

    if (
      assetSizes.get(mapping.assetId) !== mapping.size
    ) {
      throw new Error(
        `Beat Lab mapping "${mapping.name}" has inconsistent audio size metadata.`
      );
    }
  }

  /* -------------------------
     PIANO SAMPLER MAPPINGS
  ------------------------- */

  const pianoMappingIds = new Set<string>();

  for (const mapping of value.pianoMappings) {
    if (
      !isRecord(mapping) ||
      !isNonEmptyString(mapping.id, 256) ||
      !isNonEmptyString(mapping.assetId, 256) ||
      !isNonEmptyString(mapping.name, 500) ||
      typeof mapping.mimeType !== "string" ||
      mapping.mimeType.length > 255 ||
      !isSafeNonNegativeInteger(mapping.size) ||
      !isValidVelocityRange(
        mapping.velocityMin,
        mapping.velocityMax
      ) ||
      !isNonEmptyString(mapping.createdAt, 100) ||
      !isNonEmptyString(mapping.contentHash, 256) ||
      typeof mapping.rootMidi !== "number" ||
      !Number.isInteger(mapping.rootMidi) ||
      mapping.rootMidi < 21 ||
      mapping.rootMidi > 108
    ) {
      throw new Error(
        "The backup contains an invalid Piano Sampler mapping."
      );
    }

    if (pianoMappingIds.has(mapping.id)) {
      throw new Error(
        "The backup contains duplicate Piano Sampler mapping IDs."
      );
    }

    pianoMappingIds.add(mapping.id);

    if (!assetIds.has(mapping.assetId)) {
      throw new Error(
        `Piano mapping "${mapping.name}" refers to an audio asset that is not present in the backup.`
      );
    }

    if (
      assetSizes.get(mapping.assetId) !== mapping.size
    ) {
      throw new Error(
        `Piano mapping "${mapping.name}" has inconsistent audio size metadata.`
      );
    }
  }

  /* -------------------------
     SAMPLE PACKS
  ------------------------- */

  let totalPackItems = 0;

  const packIds = new Set<string>();
  const packHashes = new Set<string>();

  for (const pack of value.samplePacks) {
    if (
      !isRecord(pack) ||
      !isNonEmptyString(pack.id, 256) ||
      !isNonEmptyString(pack.name, 500) ||
      !isNonEmptyString(pack.archiveName, 500) ||
      !isNonEmptyString(pack.archiveHash, 256) ||
      !isNonEmptyString(pack.installedAt, 100) ||
      !Array.isArray(pack.items) ||
      !isSafeNonNegativeInteger(pack.totalAudioSize) ||
      !isSafeNonNegativeInteger(pack.newAssetsCount) ||
      !isSafeNonNegativeInteger(pack.reusedAssetsCount) ||
      !isSafeNonNegativeInteger(pack.skippedCount)
    ) {
      throw new Error(
        "The backup contains an invalid Sample Pack record."
      );
    }

    if (pack.items.length > MAX_SAMPLE_PACK_ITEMS) {
      throw new Error(
        `Sample Pack "${pack.name}" contains too many items.`
      );
    }

    if (
      packIds.has(pack.id) ||
      packHashes.has(pack.archiveHash)
    ) {
      throw new Error(
        "The backup contains duplicate Sample Pack identifiers."
      );
    }

    packIds.add(pack.id);
    packHashes.add(pack.archiveHash);

    totalPackItems += pack.items.length;

    if (
      !Number.isSafeInteger(totalPackItems) ||
      totalPackItems > MAX_TOTAL_SAMPLE_PACK_ITEMS
    ) {
      throw new Error(
        "The backup contains too many Sample Pack items."
      );
    }

    let packAudioBytes = 0;

    for (const item of pack.items) {
      if (
        !isRecord(item) ||
        !isNonEmptyString(item.assetId, 256) ||
        !isNonEmptyString(item.name, 500) ||
        typeof item.sourcePath !== "string" ||
        item.sourcePath.length > 2_000 ||
        typeof item.mimeType !== "string" ||
        item.mimeType.length > 255 ||
        !isSafeNonNegativeInteger(item.size) ||
        typeof item.category !== "string" ||
        !VALID_SAMPLE_CATEGORIES.has(
          item.category as SampleCategory
        )
      ) {
        throw new Error(
          `Sample Pack "${pack.name}" contains invalid item metadata.`
        );
      }

      if (!assetIds.has(item.assetId)) {
        throw new Error(
          `Sample Pack "${pack.name}" refers to an audio asset that is not present in the backup.`
        );
      }

      if (
        assetSizes.get(item.assetId) !== item.size
      ) {
        throw new Error(
          `Sample Pack "${pack.name}" contains an item with inconsistent audio size metadata.`
        );
      }

      packAudioBytes += item.size;

      if (!Number.isSafeInteger(packAudioBytes)) {
        throw new Error(
          `Sample Pack "${pack.name}" has an invalid total audio size.`
        );
      }
    }

    if (packAudioBytes !== pack.totalAudioSize) {
      throw new Error(
        `Sample Pack "${pack.name}" has inconsistent audio size metadata.`
      );
    }
  }

  /* -------------------------
     PROJECT LOCAL STORAGE
  ------------------------- */

  const localStorageKeys = new Set<string>();

  let totalLocalStorageBytes = 0;

  for (const entry of value.localStorage) {
    if (
      !isRecord(entry) ||
      !isNonEmptyString(
        entry.key,
        MAX_STORAGE_KEY_LENGTH
      ) ||
      !entry.key.startsWith("studio-") ||
      typeof entry.value !== "string"
    ) {
      throw new Error(
        "The backup contains invalid project storage data."
      );
    }

    if (localStorageKeys.has(entry.key)) {
      throw new Error(
        "The backup contains duplicate project storage keys."
      );
    }

    localStorageKeys.add(entry.key);

    totalLocalStorageBytes +=
      getUtf8ByteLength(entry.key) +
      getUtf8ByteLength(entry.value);

    if (
      !Number.isSafeInteger(totalLocalStorageBytes) ||
      totalLocalStorageBytes > MAX_STORAGE_VALUE_BYTES
    ) {
      throw new Error(
        "The backup contains too much project storage data."
      );
    }
  }

  const backupRegistry = value.localStorage.find(
    (entry: unknown) =>
      isRecord(entry) &&
      entry.key === PROJECT_REGISTRY_KEY
  );

  if (
    backupRegistry &&
    isRecord(backupRegistry)
  ) {
    parseProjectRegistry(
      String(backupRegistry.value),
      "Backup"
    );
  }
}

/* =========================================================
   ZIP STREAM WRITER
========================================================= */

async function addBlobToZip(
  zip: Zip,
  path: string,
  blob: Blob
): Promise<void> {
  const entry = new ZipPassThrough(path);

  zip.add(entry);

  if (typeof blob.stream !== "function") {
    const buffer = new Uint8Array(
      await blob.arrayBuffer()
    );

    entry.push(buffer, true);

    return;
  }

  const reader = blob.stream().getReader();

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        entry.push(new Uint8Array(0), true);
        break;
      }

      if (result.value) {
        entry.push(result.value);
      }
    }
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // The source stream may already be closed.
    }

    throw error;
  } finally {
    reader.releaseLock();
  }
}

/* =========================================================
   CREATE BACKUP
========================================================= */

export async function createStudioBackup(
  onProgress?: (
    progress: StudioBackupProgress
  ) => void
): Promise<Blob> {
  await initializeStudioLibrary();

  reportProgress(onProgress, {
    phase: "export",
    message: "Reading Studio project data...",
    current: 0,
    total: 1,
    percent: 0
  });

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

  if (assets.length > MAX_BACKUP_ASSETS) {
    throw new Error(
      `The library contains ${assets.length} assets. The current backup limit is ${MAX_BACKUP_ASSETS}.`
    );
  }

  const localStorageEntries =
    readStudioLocalStorage();

  const backupAssets: BackupAsset[] = assets.map(
    (asset, index) => ({
      ...asset,
      path: `assets/${String(index).padStart(6, "0")}.bin`
    })
  );

  const manifest: StudioBackupManifest = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    createdAt: new Date().toISOString(),

    assets: backupAssets,

    drumMappings,
    pianoMappings,

    samplePacks,

    localStorage: localStorageEntries
  };

  /*
   * Do not export a backup that Studio itself would reject.
   */
  validateManifest(manifest);

  const manifestBytes = strToU8(
    JSON.stringify(manifest)
  );

  if (
    manifestBytes.byteLength > MAX_MANIFEST_BYTES
  ) {
    throw new Error(
      "The Studio project manifest is too large to export safely."
    );
  }

  let declaredAudioBytes = 0;

  for (const asset of backupAssets) {
    declaredAudioBytes += asset.size;

    if (
      !Number.isSafeInteger(declaredAudioBytes) ||
      declaredAudioBytes > MAX_BACKUP_AUDIO_BYTES
    ) {
      throw new Error(
        "The total audio library is too large for one Studio backup."
      );
    }
  }

  const outputParts: BlobPart[] = [];

  const zip = new Zip();

  const outputPromise = new Promise<Blob>(
    (resolve, reject) => {
      zip.ondata = (
        error,
        data,
        final
      ) => {
        if (error) {
          reject(toError(error));
          return;
        }

        if (data && data.byteLength > 0) {
          const copy = new Uint8Array(
            data.byteLength
          );

          copy.set(data);

          outputParts.push(copy.buffer);
        }

        if (final) {
          resolve(
            new Blob(outputParts, {
              type: "application/zip"
            })
          );
        }
      };
    }
  );

  const manifestFile = new ZipPassThrough(
    MANIFEST_PATH
  );

  zip.add(manifestFile);

  manifestFile.push(manifestBytes, true);

  let totalAudioBytes = 0;

  try {
    for (
      let index = 0;
      index < backupAssets.length;
      index++
    ) {
      const asset = backupAssets[index];

      reportProgress(onProgress, {
        phase: "export",
        message: `Preparing audio: ${asset.name}`,
        current: index,
        total: backupAssets.length,
        percent: clampPercent(
          index,
          backupAssets.length
        )
      });

      const blob = await getStudioAudioBlob(
        asset.id
      );

      if (!blob) {
        throw new Error(
          `Audio file "${asset.name}" is missing from local storage. Backup was stopped.`
        );
      }

      if (blob.size !== asset.size) {
        throw new Error(
          `Audio file "${asset.name}" has an unexpected size. Backup was stopped.`
        );
      }

      if (blob.size > MAX_SINGLE_ASSET_BYTES) {
        throw new Error(
          `Audio file "${asset.name}" exceeds the safe backup file size limit.`
        );
      }

      totalAudioBytes += blob.size;

      if (
        !Number.isSafeInteger(totalAudioBytes) ||
        totalAudioBytes > MAX_BACKUP_AUDIO_BYTES
      ) {
        throw new Error(
          "The total audio library is too large for one Studio backup."
        );
      }

      await addBlobToZip(
        zip,
        asset.path,
        blob
      );
    }

    reportProgress(onProgress, {
      phase: "export",
      message: "Finalizing Studio backup...",
      current: backupAssets.length,
      total: backupAssets.length,
      percent: 100
    });

    zip.end();

    const backup = await outputPromise;

    if (
      backup.size > MAX_BACKUP_ARCHIVE_BYTES
    ) {
      throw new Error(
        "The generated Studio backup exceeds the supported archive size."
      );
    }

    return backup;
  } catch (error) {
    try {
      zip.terminate();
    } catch {
      // The ZIP stream may already be terminated.
    }

    throw error;
  }
}

/* =========================================================
   ZIP SIGNATURE VALIDATION
========================================================= */

async function validateZipSignature(
  archive: Blob
): Promise<void> {
  if (!archive || archive.size === 0) {
    throw new Error(
      "The selected backup file is empty."
    );
  }

  if (
    archive.size > MAX_BACKUP_ARCHIVE_BYTES
  ) {
    throw new Error(
      "The selected backup archive is larger than Studio's supported backup limit."
    );
  }

  const header = new Uint8Array(
    await archive.slice(0, 4).arrayBuffer()
  );

  const validSignature =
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

  if (!validSignature) {
    throw new Error(
      "The selected file does not have a valid ZIP signature."
    );
  }
}

/* =========================================================
   PROJECT LOCAL STORAGE PREFLIGHT
========================================================= */

/**
 * Checks the current local project registry before the
 * restore process starts writing audio assets.
 */
function validateLocalProjectRestoreTarget(
  backupEntries: LocalStorageBackupEntry[]
): void {
  if (typeof localStorage === "undefined") {
    throw new Error(
      "Local storage is unavailable. Project data cannot be restored."
    );
  }

  try {
    parseProjectRegistry(
      localStorage.getItem(PROJECT_REGISTRY_KEY),
      "Current Studio"
    );

    const backupRegistry = backupEntries.find(
      (entry) =>
        entry.key === PROJECT_REGISTRY_KEY
    );

    if (backupRegistry) {
      parseProjectRegistry(
        backupRegistry.value,
        "Backup"
      );
    }
  } catch (error) {
    throw new Error(
      `Project restore preflight failed: ${toError(error).message}`
    );
  }
}

/* =========================================================
   ARCHIVE STREAM PROCESSOR
========================================================= */

/**
 * Processes a backup archive in one of two modes:
 *
 * validate:
 * - Reads the complete manifest.
 * - Checks every ZIP entry.
 * - Checks every audio size.
 * - Checks duplicate and missing entries.
 * - Does not write audio or project data.
 *
 * restore:
 * - Performs the same structural checks again.
 * - Registers validated audio assets.
 * - Builds the old-to-new asset ID map.
 */
async function processBackupArchivePass(
  archive: Blob,
  mode: ArchivePassMode,
  onProgress?: (
    progress: StudioBackupProgress
  ) => void
): Promise<ArchivePassResult> {
  const assetsByPath = new Map<string, BackupAsset>();

  const seenPaths = new Set<string>();

  const assetIdMap = new Map<string, string>();

  let manifest: StudioBackupManifest | null = null;

  let streamFailure: Error | null = null;

  let archiveEntryCount = 0;
  let manifestEntrySeen = false;

  let totalAudioBytes = 0;

  let registered = 0;
  let created = 0;
  let reused = 0;

  let registrationQueue: Promise<void> =
    Promise.resolve();

  const unzipper = new Unzip((entry) => {
    archiveEntryCount++;

    if (streamFailure) {
      return;
    }

    if (
      archiveEntryCount > MAX_ARCHIVE_ENTRIES
    ) {
      streamFailure = new Error(
        "The backup contains too many ZIP entries."
      );

      return;
    }

    /* -------------------------
       MANIFEST
    ------------------------- */

    if (entry.name === MANIFEST_PATH) {
      if (
        manifestEntrySeen ||
        archiveEntryCount !== 1
      ) {
        streamFailure = new Error(
          "The backup must contain exactly one manifest as its first ZIP entry."
        );

        return;
      }

      manifestEntrySeen = true;

      const chunks: Uint8Array[] = [];

      let manifestSize = 0;

      entry.ondata = (
        error,
        data,
        final
      ) => {
        if (error) {
          streamFailure = toError(error);
          return;
        }

        if (streamFailure) {
          return;
        }

        if (data && data.byteLength > 0) {
          manifestSize += data.byteLength;

          if (
            manifestSize > MAX_MANIFEST_BYTES
          ) {
            streamFailure = new Error(
              "The backup manifest exceeds the supported size."
            );

            return;
          }

          chunks.push(data);
        }

        if (final) {
          try {
            const bytes = concatenateChunks(
              chunks,
              manifestSize
            );

            const parsed = JSON.parse(
              strFromU8(bytes)
            ) as unknown;

            validateManifest(parsed);

            manifest = parsed;

            assetsByPath.clear();

            for (const asset of parsed.assets) {
              assetsByPath.set(
                asset.path,
                asset
              );
            }
          } catch (error) {
            streamFailure = new Error(
              `Invalid Studio backup manifest: ${toError(error).message}`
            );
          }
        }
      };

      entry.start();

      return;
    }

    /* -------------------------
       ALL OTHER ENTRIES
    ------------------------- */

    if (!manifest) {
      streamFailure = new Error(
        "The backup manifest must appear before the audio files."
      );

      return;
    }

    if (!entry.name.startsWith("assets/")) {
      streamFailure = new Error(
        `The backup contains an unsupported ZIP entry: ${entry.name}`
      );

      return;
    }

    const metadata = assetsByPath.get(entry.name);

    if (!metadata) {
      streamFailure = new Error(
        `The backup contains an unregistered audio file: ${entry.name}`
      );

      return;
    }

    if (seenPaths.has(entry.name)) {
      streamFailure = new Error(
        `The backup contains a duplicate audio entry: ${entry.name}`
      );

      return;
    }

    seenPaths.add(entry.name);

    if (
      typeof entry.originalSize === "number" &&
      entry.originalSize >= 0 &&
      entry.originalSize !== metadata.size
    ) {
      streamFailure = new Error(
        `The audio entry "${metadata.name}" has an invalid declared size.`
      );

      return;
    }

    const chunks: Uint8Array[] = [];

    let currentAssetBytes = 0;

    entry.ondata = (
      error,
      data,
      final
    ) => {
      if (error) {
        streamFailure = toError(error);
        return;
      }

      if (streamFailure) {
        return;
      }

      if (data && data.byteLength > 0) {
        currentAssetBytes += data.byteLength;
        totalAudioBytes += data.byteLength;

        if (
          currentAssetBytes > metadata.size ||
          currentAssetBytes > MAX_SINGLE_ASSET_BYTES ||
          totalAudioBytes > MAX_BACKUP_AUDIO_BYTES ||
          !Number.isSafeInteger(totalAudioBytes)
        ) {
          streamFailure = new Error(
            "The backup exceeds the supported audio data size."
          );

          return;
        }

        /*
         * Validation mode counts bytes without keeping
         * entire audio files in memory.
         *
         * Restore mode needs the chunks to create a Blob
         * for StudioLibrary registration.
         */
        if (mode === "restore") {
          chunks.push(data);
        }
      }

      if (final) {
        if (
          currentAssetBytes !== metadata.size
        ) {
          streamFailure = new Error(
            `Audio file "${metadata.name}" has an unexpected size.`
          );

          return;
        }

        if (mode === "restore") {
          const blob = new Blob(
            chunks as BlobPart[],
            {
              type: metadata.type || "audio/unknown"
            }
          );

          registrationQueue =
            registrationQueue.then(async () => {
              if (streamFailure) {
                throw streamFailure;
              }

              const result =
                await registerStudioAudioAsset(
                  blob,
                  {
                    name: metadata.name,
                    mimeType: metadata.type,
                    category: metadata.category,
                    createdAt: metadata.createdAt
                  }
                );

              assetIdMap.set(
                metadata.id,
                result.assetId
              );

              registered++;

              if (result.created) {
                created++;
              } else {
                reused++;
              }

              const currentManifest = manifest;

              reportProgress(onProgress, {
                phase: "restore",
                message: `Restoring audio: ${metadata.name}`,
                current: registered,
                total:
                  currentManifest?.assets.length || 0,
                percent: clampPercent(
                  registered,
                  currentManifest?.assets.length || 0
                )
              });
            });
        }
      }
    };

    entry.start();
  });

  unzipper.register(UnzipInflate);

  if (typeof archive.stream !== "function") {
    throw new Error(
      "This browser does not support streaming ZIP restore. Use a current version of Chrome or Edge."
    );
  }

  const reader = archive.stream().getReader();

  try {
    while (true) {
      const result = await reader.read();

      const chunk =
        result.value || new Uint8Array(0);

      unzipper.push(chunk, result.done);

      /*
       * In restore mode, do not continue reading the archive
       * while a previous audio registration is still running.
       */
      await registrationQueue;

      if (streamFailure) {
        throw streamFailure;
      }

      if (result.done) {
        break;
      }
    }

    await registrationQueue;
  } catch (error) {
    try {
      await reader.cancel();
    } catch {
      // The source stream may already be closed.
    }

    if (
      mode === "restore" &&
      registered > 0
    ) {
      throw new Error(
        [
          `Could not restore the Studio backup: ${toError(error).message}`,
          "",
          `${registered} audio assets were already registered before the error.`,
          "Those files remain valid library assets. Retrying the same backup is safe because Studio deduplicates audio by content."
        ].join("\n")
      );
    }

    throw new Error(
      `Could not read the Studio backup: ${toError(error).message}`
    );
  } finally {
    reader.releaseLock();
  }

  if (streamFailure) {
    throw streamFailure;
  }

  if (!manifest) {
    throw new Error(
      "The selected ZIP file is not a valid Studio backup."
    );
  }

  /*
   * TypeScript cannot reliably track assignments to
   * "manifest" because it is assigned inside the ZIP
   * stream callback above.
   *
   * The runtime check immediately above guarantees that
   * the manifest exists before this point.
   */
  const validatedManifest = manifest as StudioBackupManifest;

  if (
    seenPaths.size !== validatedManifest.assets.length
  ) {
    throw new Error(
      "The backup is incomplete. One or more audio files are missing."
    );
  }

  let expectedAudioBytes = 0;

  for (const asset of validatedManifest.assets) {
    expectedAudioBytes += asset.size;
  }

  if (
    totalAudioBytes !== expectedAudioBytes
  ) {
    throw new Error(
      "The backup contains an inconsistent total audio size."
    );
  }

  return {
    manifest: validatedManifest,
    assetIdMap,
    registered,
    created,
    reused,
    totalAudioBytes
  };
}

/* =========================================================
   PUBLIC BACKUP VALIDATION
========================================================= */

/**
 * Validates a complete Studio backup without modifying
 * local databases, localStorage or the audio library.
 *
 * Use this before clearing or replacing an existing workspace.
 */
export async function validateStudioBackup(
  archive: Blob
): Promise<void> {
  await validateZipSignature(archive);

  await processBackupArchivePass(
    archive,
    "validate"
  );
}

/* =========================================================
   RESTORE AUDIO ASSETS — TWO PASSES
========================================================= */

async function readBackupAndRegisterAssets(
  archive: Blob,
  onProgress?: (
    progress: StudioBackupProgress
  ) => void
): Promise<{
  manifest: StudioBackupManifest;
  assetIdMap: Map<string, string>;
  registered: number;
  created: number;
  reused: number;
}> {
  /*
   * PASS 1:
   * Validate the complete archive.
   * No local library initialization or writes happen here.
   */
  await validateStudioBackup(archive);

  /*
   * PASS 2 starts only after the complete archive passed
   * validation.
   *
   * Library initialization may perform local migrations,
   * so it deliberately happens after archive validation.
   */
  await initializeStudioLibrary();

  const restored = await processBackupArchivePass(
    archive,
    "restore",
    onProgress
  );

  return {
    manifest: restored.manifest,
    assetIdMap: restored.assetIdMap,
    registered: restored.registered,
    created: restored.created,
    reused: restored.reused
  };
}

/* =========================================================
   RESTORE DRUM AND PIANO MAPPINGS
========================================================= */

async function restoreInstrumentMappings(
  drumMappings: StudioDrumSampleMapping[],
  pianoMappings: StudioPianoSampleMapping[],
  assetIdMap: Map<string, string>,
  warnings: string[],
  onProgress?: (
    progress: StudioBackupProgress
  ) => void
): Promise<{
  drums: number;
  piano: number;
}> {
  let drums = 0;
  let piano = 0;

  const total =
    drumMappings.length + pianoMappings.length;

  let current = 0;

  for (const mapping of drumMappings) {
    current++;

    const assetId = assetIdMap.get(
      mapping.assetId
    );

    if (!assetId) {
      warnings.push(
        `Beat Lab mapping "${mapping.name}" was skipped because its audio asset is missing.`
      );

      continue;
    }

    const blob = await getStudioAudioBlob(assetId);

    if (!blob) {
      warnings.push(
        `Beat Lab mapping "${mapping.name}" could not find its restored audio file.`
      );

      continue;
    }

    await registerDrumSample(blob, {
      lane: mapping.lane,
      name: mapping.name,
      mimeType: mapping.mimeType || blob.type,
      velocityMin: mapping.velocityMin,
      velocityMax: mapping.velocityMax,
      createdAt: mapping.createdAt
    });

    drums++;

    reportProgress(onProgress, {
      phase: "restore",
      message: `Restoring Beat Lab mapping: ${mapping.name}`,
      current,
      total,
      percent: clampPercent(current, total)
    });
  }

  for (const mapping of pianoMappings) {
    current++;

    const assetId = assetIdMap.get(
      mapping.assetId
    );

    if (!assetId) {
      warnings.push(
        `Piano mapping "${mapping.name}" was skipped because its audio asset is missing.`
      );

      continue;
    }

    const blob = await getStudioAudioBlob(assetId);

    if (!blob) {
      warnings.push(
        `Piano mapping "${mapping.name}" could not find its restored audio file.`
      );

      continue;
    }

    await registerPianoSample(blob, {
      name: mapping.name,
      mimeType: mapping.mimeType || blob.type,
      rootMidi: mapping.rootMidi,
      velocityMin: mapping.velocityMin,
      velocityMax: mapping.velocityMax,
      createdAt: mapping.createdAt
    });

    piano++;

    reportProgress(onProgress, {
      phase: "restore",
      message: `Restoring Piano Sampler mapping: ${mapping.name}`,
      current,
      total,
      percent: clampPercent(current, total)
    });
  }

  return {
    drums,
    piano
  };
}

/* =========================================================
   SAMPLE PACK DATABASE
========================================================= */

function openPackDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      PACK_DATABASE_NAME,
      PACK_DATABASE_VERSION
    );

    let settled = false;

    request.onupgradeneeded = () => {
      const database = request.result;

      if (
        !database.objectStoreNames.contains(
          PACK_STORE_NAME
        )
      ) {
        database.createObjectStore(
          PACK_STORE_NAME,
          {
            keyPath: "id"
          }
        );
      }
    };

    request.onsuccess = () => {
      const database = request.result;

      database.onversionchange = () => {
        database.close();
      };

      if (settled) {
        database.close();
        return;
      }

      settled = true;
      resolve(database);
    };

    request.onerror = () => {
      if (settled) {
        return;
      }

      settled = true;

      reject(
        request.error ||
          new Error(
            "Could not open the Sample Pack database."
          )
      );
    };

    request.onblocked = () => {
      console.warn(
        "Opening the Sample Pack database is waiting for another Studio tab."
      );
    };
  });
}

function readPackRecords(
  database: IDBDatabase
): Promise<SamplePackRecord[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      PACK_STORE_NAME,
      "readonly"
    );

    const request = transaction
      .objectStore(PACK_STORE_NAME)
      .getAll();

    let records: SamplePackRecord[] = [];

    request.onsuccess = () => {
      records = request.result as SamplePackRecord[];
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(
            "Could not read Sample Pack records."
          )
      );
    };

    transaction.oncomplete = () => {
      resolve(records);
    };

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(
            "Could not read Sample Pack records."
          )
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(
            "Reading Sample Pack records was interrupted."
          )
      );
    };
  });
}

function writePackRecords(
  database: IDBDatabase,
  records: SamplePackRecord[]
): Promise<void> {
  if (records.length === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      PACK_STORE_NAME,
      "readwrite"
    );

    const store = transaction.objectStore(
      PACK_STORE_NAME
    );

    for (const record of records) {
      store.put(record);
    }

    transaction.oncomplete = () => {
      resolve();
    };

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(
            "Could not restore Sample Pack records."
          )
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(
            "Restoring Sample Pack records was interrupted."
          )
      );
    };
  });
}

/* =========================================================
   RESTORE SAMPLE PACKS
========================================================= */

async function restoreSamplePacks(
  backupPacks: SamplePackRecord[],
  assetIdMap: Map<string, string>,
  warnings: string[]
): Promise<number> {
  if (backupPacks.length === 0) {
    return 0;
  }

  const database = await openPackDatabase();

  try {
    const existingPacks = await readPackRecords(database);

    const existingArchiveHashes = new Set(
      existingPacks
        .map((pack) => pack.archiveHash)
        .filter(Boolean)
    );

    const existingIds = new Set(
      existingPacks.map((pack) => pack.id)
    );

    const recordsToWrite: SamplePackRecord[] = [];

    for (const pack of backupPacks) {
      if (
        existingArchiveHashes.has(pack.archiveHash)
      ) {
        continue;
      }

      const items: SamplePackRecord["items"] = [];

      for (const item of pack.items) {
        const restoredAssetId = assetIdMap.get(
          item.assetId
        );

        if (!restoredAssetId) {
          warnings.push(
            `Sample Pack "${pack.name}" contains an item whose audio asset could not be restored.`
          );

          continue;
        }

        items.push({
          ...item,
          assetId: restoredAssetId
        });
      }

      let restoredId = pack.id;

      if (existingIds.has(restoredId)) {
        restoredId = crypto.randomUUID();
      }

      const restoredPack: SamplePackRecord = {
        ...pack,
        id: restoredId,
        items
      };

      recordsToWrite.push(restoredPack);

      existingIds.add(restoredId);
      existingArchiveHashes.add(pack.archiveHash);
    }

    await writePackRecords(
      database,
      recordsToWrite
    );

    return recordsToWrite.length;
  } finally {
    database.close();
  }
}

/* =========================================================
   REMAP ASSET REFERENCES IN PROJECT DATA
========================================================= */

const ASSET_ID_FIELDS = new Set([
  "assetid",
  "audioassetid",
  "sampleassetid",
  "sourceassetid"
]);

const ASSET_ID_ARRAY_FIELDS = new Set([
  "assetids",
  "audioassetids",
  "sampleassetids"
]);

function remapAssetReferences(
  value: unknown,
  assetIdMap: Map<string, string>
): unknown {
  if (Array.isArray(value)) {
    return value.map((item) =>
      remapAssetReferences(item, assetIdMap)
    );
  }

  if (!isRecord(value)) {
    return value;
  }

  const result: Record<string, unknown> = {};

  for (const [key, child] of Object.entries(value)) {
    const normalizedKey = key.toLowerCase();

    if (
      ASSET_ID_FIELDS.has(normalizedKey) &&
      typeof child === "string"
    ) {
      result[key] =
        assetIdMap.get(child) || child;

      continue;
    }

    if (
      ASSET_ID_ARRAY_FIELDS.has(normalizedKey) &&
      Array.isArray(child)
    ) {
      result[key] = child.map((id) =>
        typeof id === "string"
          ? assetIdMap.get(id) || id
          : id
      );

      continue;
    }

    result[key] = remapAssetReferences(
      child,
      assetIdMap
    );
  }

  return result;
}

/* =========================================================
   PROJECT RESTORE PREFLIGHT
========================================================= */

function validateProjectRestoreTarget(
  backupEntries: LocalStorageBackupEntry[]
): void {
  if (typeof localStorage === "undefined") {
    throw new Error(
      "Local storage is unavailable. Project data cannot be restored."
    );
  }

  parseProjectRegistry(
    localStorage.getItem(PROJECT_REGISTRY_KEY),
    "Current Studio"
  );

  const backupRegistry = backupEntries.find(
    (entry) =>
      entry.key === PROJECT_REGISTRY_KEY
  );

  if (backupRegistry) {
    parseProjectRegistry(
      backupRegistry.value,
      "Backup"
    );
  }
}

/* =========================================================
   PROJECT LOCAL STORAGE RESTORE
========================================================= */

function restoreProjectLocalStorage(
  backupEntries: LocalStorageBackupEntry[],
  assetIdMap: Map<string, string>
): {
  projectsAdded: number;
  projectDataKeysAdded: number;
} {
  validateProjectRestoreTarget(backupEntries);

  const backupRegistryEntry = backupEntries.find(
    (entry) =>
      entry.key === PROJECT_REGISTRY_KEY
  );

  const currentRegistryRaw = localStorage.getItem(
    PROJECT_REGISTRY_KEY
  );

  const currentProjects = parseProjectRegistry(
    currentRegistryRaw,
    "Current Studio"
  );

  const backupProjects = parseProjectRegistry(
    backupRegistryEntry?.value || null,
    "Backup"
  );

  const mergedProjects = [...currentProjects];

  const existingProjectIds = new Set(
    currentProjects.map(
      (project) => project.id as string
    )
  );

  let projectsAdded = 0;

  for (const project of backupProjects) {
    const projectId = project.id as string;

    if (existingProjectIds.has(projectId)) {
      continue;
    }

    const remapped = remapAssetReferences(
      project,
      assetIdMap
    ) as Record<string, unknown>;

    mergedProjects.push(remapped);

    existingProjectIds.add(projectId);
    projectsAdded++;
  }

  const writes = new Map<string, string>();

  for (const entry of backupEntries) {
    if (entry.key === PROJECT_REGISTRY_KEY) {
      continue;
    }

    if (!entry.key.startsWith("studio-")) {
      continue;
    }

    /*
     * Existing local values are not overwritten.
     * Cloud restore is expected to run on an empty workspace.
     */
    if (
      localStorage.getItem(entry.key) !== null
    ) {
      continue;
    }

    let restoredValue = entry.value;

    try {
      const parsed = JSON.parse(entry.value);

      restoredValue = JSON.stringify(
        remapAssetReferences(
          parsed,
          assetIdMap
        )
      );
    } catch {
      restoredValue = entry.value;
    }

    writes.set(
      entry.key,
      restoredValue
    );
  }

  if (backupRegistryEntry) {
    writes.set(
      PROJECT_REGISTRY_KEY,
      JSON.stringify(mergedProjects)
    );
  }

  const previousValues = new Map<
    string,
    string | null
  >();

  const appliedKeys: string[] = [];

  try {
    for (const [key, value] of writes) {
      previousValues.set(
        key,
        localStorage.getItem(key)
      );

      localStorage.setItem(key, value);

      appliedKeys.push(key);
    }
  } catch (error) {
    const rollbackErrors: string[] = [];

    for (const key of appliedKeys.reverse()) {
      try {
        const previous = previousValues.get(key);

        if (
          previous === null ||
          previous === undefined
        ) {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, previous);
        }
      } catch {
        rollbackErrors.push(key);
      }
    }

    if (rollbackErrors.length > 0) {
      throw new Error(
        `Project restore failed and some values could not be rolled back: ${rollbackErrors.join(", ")}. ${toError(error).message}`
      );
    }

    throw new Error(
      `Project data restore failed. Existing data was preserved. ${toError(error).message}`
    );
  }

  return {
    projectsAdded,
    projectDataKeysAdded: writes.size
  };
}

/* =========================================================
   RESTORE BACKUP — PUBLIC API
========================================================= */

export async function restoreStudioBackup(
  archive: File,
  onProgress?: (
    progress: StudioBackupProgress
  ) => void
): Promise<StudioBackupRestoreResult> {
  if (
    !archive.name.toLowerCase().endsWith(".zip") &&
    archive.type !== "application/zip"
  ) {
    throw new Error(
      "Choose a Studio backup ZIP archive."
    );
  }

  /*
   * Validate the complete archive before initializing
   * Studio or making any local changes.
   */
  await validateStudioBackup(archive);

  /*
   * The local project registry is also checked before
   * the first audio asset is registered.
   */
  const validation = await processBackupArchivePass(
    archive,
    "validate"
  );

  validateProjectRestoreTarget(
    validation.manifest.localStorage
  );

  reportProgress(onProgress, {
    phase: "restore",
    message: "Backup validated. Preparing Studio...",
    current: 0,
    total: 1,
    percent: 0
  });

  /*
   * Library initialization can perform local migrations.
   * It is intentionally delayed until after ZIP validation.
   */
  await initializeStudioLibrary();

  /*
   * Register audio assets only after both archive and
   * project restore preflight checks have passed.
   */
  const restored = await processBackupArchivePass(
    archive,
    "restore",
    onProgress
  );

  const warnings: string[] = [];

  reportProgress(onProgress, {
    phase: "restore",
    message: "Restoring instrument mappings...",
    current: 0,
    total:
      restored.manifest.drumMappings.length +
      restored.manifest.pianoMappings.length,
    percent: 0
  });

  const mappings = await restoreInstrumentMappings(
    restored.manifest.drumMappings,
    restored.manifest.pianoMappings,
    restored.assetIdMap,
    warnings,
    onProgress
  );

  reportProgress(onProgress, {
    phase: "restore",
    message: "Restoring Sample Packs...",
    current: 0,
    total: restored.manifest.samplePacks.length,
    percent: 0
  });

  const samplePacks = await restoreSamplePacks(
    restored.manifest.samplePacks,
    restored.assetIdMap,
    warnings
  );

  reportProgress(onProgress, {
    phase: "restore",
    message: "Restoring projects and settings...",
    current: 0,
    total: restored.manifest.localStorage.length,
    percent: 0
  });

  const projectStorage = restoreProjectLocalStorage(
    restored.manifest.localStorage,
    restored.assetIdMap
  );

  reportProgress(onProgress, {
    phase: "restore",
    message: "Studio backup restored.",
    current: 1,
    total: 1,
    percent: 100
  });

  return {
    assetsRegistered: restored.registered,
    newAssets: restored.created,
    reusedAssets: restored.reused,

    drumMappings: mappings.drums,
    pianoMappings: mappings.piano,

    samplePacks,

    projectsAdded: projectStorage.projectsAdded,

    projectDataKeysAdded:
      projectStorage.projectDataKeysAdded,

    warnings
  };
}