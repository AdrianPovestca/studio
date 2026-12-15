import { unzip } from "fflate";

import { initializeStudioLibrary } from "./StudioLibrary";

export type SampleCategory =
  | "Drums"
  | "Bass"
  | "Keys"
  | "Synths"
  | "Guitars"
  | "Vocals"
  | "Loops"
  | "FX"
  | "Unsorted";

export interface SamplePackItem {
  assetId: string;
  name: string;
  sourcePath: string;
  mimeType: string;
  size: number;
  category: SampleCategory;
}

export interface SamplePackRecord {
  id: string;
  name: string;
  archiveName: string;
  archiveHash: string;
  installedAt: string;
  items: SamplePackItem[];
  totalAudioSize: number;
  newAssetsCount: number;
  reusedAssetsCount: number;
  skippedCount: number;
}

export interface SamplePackImportResult {
  pack: SamplePackRecord;
  newAssetsCount: number;
  reusedAssetsCount: number;
  skippedCount: number;
}

type StoredLibraryAsset = {
  id: string;
  name: string;
  type: string;
  size: number;
  category: string;
  favorite: boolean;
  createdAt: string;
  blob: Blob;
  contentHash?: string;
};

type ArchiveLimits = {
  acceptedFiles: number;
  extractedBytes: number;
  skippedFiles: number;
};

type ExtractedArchive = {
  files: Record<string, Uint8Array>;
  limits: ArchiveLimits;
};

const LIBRARY_DATABASE = "studio-local-library";
const LIBRARY_DATABASE_VERSION = 1;
const LIBRARY_STORE = "audio-assets";

const PACK_DATABASE = "studio-sample-packs";
const PACK_DATABASE_VERSION = 1;
const PACK_STORE = "packs";

const MAX_ARCHIVE_SIZE = 256 * 1024 * 1024;
const MAX_AUDIO_FILE_SIZE = 80 * 1024 * 1024;
const MAX_TOTAL_AUDIO_SIZE = 300 * 1024 * 1024;
const MAX_AUDIO_FILES = 2000;

const SUPPORTED_AUDIO_EXTENSIONS = new Set([
  "wav",
  "wave",
  "aif",
  "aiff",
  "aifc",
  "mp3",
  "ogg",
  "m4a",
  "flac"
]);

function openLibraryDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      LIBRARY_DATABASE,
      LIBRARY_DATABASE_VERSION
    );

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(LIBRARY_STORE)) {
        database.createObjectStore(LIBRARY_STORE, {
          keyPath: "id"
        });
      }
    };

    request.onsuccess = () => {
      const database = request.result;

      database.onversionchange = () => {
        database.close();
      };

      resolve(database);
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error("Could not open the Studio Sound Library.")
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          "The Studio Sound Library is blocked by another browser tab."
        )
      );
    };
  });
}

function openPackDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      PACK_DATABASE,
      PACK_DATABASE_VERSION
    );

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(PACK_STORE)) {
        database.createObjectStore(PACK_STORE, {
          keyPath: "id"
        });
      }
    };

    request.onsuccess = () => {
      const database = request.result;

      database.onversionchange = () => {
        database.close();
      };

      resolve(database);
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error("Could not open the Sample Pack Manager.")
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          "The Sample Pack Manager is blocked by another browser tab."
        )
      );
    };
  });
}

function readAllAssets(
  database: IDBDatabase
): Promise<StoredLibraryAsset[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      LIBRARY_STORE,
      "readonly"
    );

    const request = transaction
      .objectStore(LIBRARY_STORE)
      .getAll();

    let records: StoredLibraryAsset[] = [];

    request.onsuccess = () => {
      records = request.result as StoredLibraryAsset[];
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error("Could not read Sound Library assets.")
      );
    };

    transaction.oncomplete = () => resolve(records);

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error("Could not read Sound Library assets.")
      );
    };
  });
}

function writeAssets(
  database: IDBDatabase,
  assets: StoredLibraryAsset[]
): Promise<void> {
  if (assets.length === 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      LIBRARY_STORE,
      "readwrite"
    );

    const store = transaction.objectStore(LIBRARY_STORE);

    for (const asset of assets) {
      store.put(asset);
    }

    transaction.oncomplete = () => resolve();

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error("Could not save imported audio assets.")
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error("Saving imported audio assets was interrupted.")
      );
    };
  });
}

function readAllPacks(
  database: IDBDatabase
): Promise<SamplePackRecord[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      PACK_STORE,
      "readonly"
    );

    const request = transaction
      .objectStore(PACK_STORE)
      .getAll();

    let records: SamplePackRecord[] = [];

    request.onsuccess = () => {
      records = request.result as SamplePackRecord[];
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error("Could not load installed sample packs.")
      );
    };

    transaction.oncomplete = () => resolve(records);

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error("Could not load installed sample packs.")
      );
    };
  });
}

function writePack(
  database: IDBDatabase,
  pack: SamplePackRecord
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      PACK_STORE,
      "readwrite"
    );

    transaction.objectStore(PACK_STORE).put(pack);

    transaction.oncomplete = () => resolve();

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error("Could not save sample pack information.")
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error("Saving sample pack information was interrupted.")
      );
    };
  });
}

function deletePackRecord(
  database: IDBDatabase,
  id: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      PACK_STORE,
      "readwrite"
    );

    transaction.objectStore(PACK_STORE).delete(id);

    transaction.oncomplete = () => resolve();

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error("Could not remove sample pack.")
      );
    };
  });
}

async function hashBlob(blob: Blob): Promise<string> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle
  ) {
    throw new Error(
      "Studio needs Web Crypto. Open the application through HTTPS or localhost."
    );
  }

  const buffer = await blob.arrayBuffer();

  const digest = await crypto.subtle.digest(
    "SHA-256",
    buffer
  );

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function getExtension(path: string): string {
  const filename = path.split(/[\\/]/).pop() || "";
  const dotIndex = filename.lastIndexOf(".");

  if (dotIndex < 0) {
    return "";
  }

  return filename
    .slice(dotIndex + 1)
    .toLowerCase();
}

function getSafeFilename(path: string): string {
  const filename = path
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();

  if (!filename || filename === "." || filename === "..") {
    return "audio-sample";
  }

  return filename.slice(0, 180);
}

function getMimeType(filename: string): string {
  const extension = getExtension(filename);

  const mimeTypes: Record<string, string> = {
    wav: "audio/wav",
    wave: "audio/wav",
    aif: "audio/aiff",
    aiff: "audio/aiff",
    aifc: "audio/aiff",
    mp3: "audio/mpeg",
    ogg: "audio/ogg",
    m4a: "audio/mp4",
    flac: "audio/flac"
  };

  return mimeTypes[extension] || "audio/unknown";
}

function detectCategory(path: string): SampleCategory {
  const value = path.toLowerCase();

  if (
    /(^|[/_\-\s])(drum|drums|kick|snare|hat|hihat|clap|percussion)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Drums";
  }

  if (
    /(^|[/_\-\s])(808|bass|sub|lowend)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Bass";
  }

  if (
    /(^|[/_\-\s])(piano|keys|keyboard|electricpiano|epiano)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Keys";
  }

  if (
    /(^|[/_\-\s])(synth|synths|lead|pad|pluck|arpeggio)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Synths";
  }

  if (
    /(^|[/_\-\s])(guitar|guitars|strings)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Guitars";
  }

  if (
    /(^|[/_\-\s])(vocal|vocals|voice|voices|acapella)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Vocals";
  }

  if (
    /(^|[/_\-\s])(loop|loops|stem|stems)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "Loops";
  }

  if (
    /(^|[/_\-\s])(fx|sfx|effect|effects|riser|impact|texture|transition|atmosphere)([/_\-\s.]|$)/.test(
      value
    )
  ) {
    return "FX";
  }

  return "Unsorted";
}

function copyToArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);

  copy.set(bytes);

  return copy.buffer;
}

async function extractAudioFiles(
  archive: File
): Promise<ExtractedArchive> {
  const bytes = new Uint8Array(
    await archive.arrayBuffer()
  );

  const limits: ArchiveLimits = {
    acceptedFiles: 0,
    extractedBytes: 0,
    skippedFiles: 0
  };

  const files = await new Promise<Record<string, Uint8Array>>(
    (resolve, reject) => {
      unzip(
        bytes,
        {
          filter: (file) => {
            const path = file.name;

            if (!path || path.endsWith("/")) {
              return false;
            }

            const filename = getSafeFilename(path);

            if (
              path.includes("/__MACOSX/") ||
              filename.startsWith("._")
            ) {
              return false;
            }

            const extension = getExtension(path);

            if (!SUPPORTED_AUDIO_EXTENSIONS.has(extension)) {
              limits.skippedFiles++;
              return false;
            }

            if (
              file.compression !== 0 &&
              file.compression !== 8
            ) {
              limits.skippedFiles++;
              return false;
            }

            if (
              file.originalSize <= 0 ||
              file.originalSize > MAX_AUDIO_FILE_SIZE
            ) {
              limits.skippedFiles++;
              return false;
            }

            if (
              limits.acceptedFiles >= MAX_AUDIO_FILES ||
              limits.extractedBytes + file.originalSize >
                MAX_TOTAL_AUDIO_SIZE
            ) {
              limits.skippedFiles++;
              return false;
            }

            limits.acceptedFiles++;
            limits.extractedBytes += file.originalSize;

            return true;
          }
        },
        (error, extracted) => {
          if (error) {
            reject(error);
            return;
          }

          resolve(extracted || {});
        }
      );
    }
  );

  return { files, limits };
}

function makeStoredAsset(
  id: string,
  name: string,
  category: SampleCategory,
  mimeType: string,
  blob: Blob,
  contentHash: string
): StoredLibraryAsset {
  return {
    id,
    name,
    type: mimeType,
    size: blob.size,
    category,
    favorite: false,
    createdAt: new Date().toISOString(),
    blob,
    contentHash
  };
}

export async function listSamplePacks(): Promise<
  SamplePackRecord[]
> {
  const database = await openPackDatabase();

  try {
    const packs = await readAllPacks(database);

    return packs.sort((a, b) =>
      b.installedAt.localeCompare(a.installedAt)
    );
  } finally {
    database.close();
  }
}

export async function importSamplePack(
  archive: File
): Promise<SamplePackImportResult> {
  if (!archive.name.toLowerCase().endsWith(".zip")) {
    throw new Error("Choose a ZIP archive.");
  }

  if (
    archive.size === 0 ||
    archive.size > MAX_ARCHIVE_SIZE
  ) {
    throw new Error(
      "The ZIP archive is empty or larger than 256 MB."
    );
  }

  await initializeStudioLibrary();

  const archiveHash = await hashBlob(archive);

  const packDatabase = await openPackDatabase();

  try {
    const installedPacks = await readAllPacks(packDatabase);

    if (
      installedPacks.some(
        (pack) => pack.archiveHash === archiveHash
      )
    ) {
      throw new Error(
        `"${archive.name}" is already installed.`
      );
    }
  } finally {
    packDatabase.close();
  }

  const extracted = await extractAudioFiles(archive);

  const entries = Object.entries(extracted.files);

  if (entries.length === 0) {
    throw new Error(
      "No supported audio files were found in this ZIP archive."
    );
  }

  const libraryDatabase = await openLibraryDatabase();

  let packDatabaseForWrite: IDBDatabase | null = null;

  try {
    const existingAssets = await readAllAssets(
      libraryDatabase
    );

    const assetIdByHash = new Map<string, string>();

    const assetsToUpdate: StoredLibraryAsset[] = [];

    for (const asset of existingAssets) {
      if (!(asset.blob instanceof Blob)) {
        continue;
      }

      const contentHash =
        asset.contentHash || await hashBlob(asset.blob);

      if (!asset.contentHash) {
        assetsToUpdate.push({
          ...asset,
          contentHash
        });
      }

      if (!assetIdByHash.has(contentHash)) {
        assetIdByHash.set(contentHash, asset.id);
      }
    }

    const newAssets: StoredLibraryAsset[] = [];

    const packItems: SamplePackItem[] = [];

    let reusedAssetsCount = 0;
    let totalAudioSize = 0;

    for (const [sourcePath, bytes] of entries) {
      const name = getSafeFilename(sourcePath);
      const mimeType = getMimeType(name);
      const category = detectCategory(sourcePath);

      const blob = new Blob(
        [copyToArrayBuffer(bytes)],
        { type: mimeType }
      );

      const contentHash = await hashBlob(blob);

      const existingAssetId =
        assetIdByHash.get(contentHash);

      let assetId: string;

      if (existingAssetId) {
        assetId = existingAssetId;
        reusedAssetsCount++;
      } else {
        assetId = crypto.randomUUID();

        const storedAsset = makeStoredAsset(
          assetId,
          name,
          category,
          mimeType,
          blob,
          contentHash
        );

        newAssets.push(storedAsset);

        assetIdByHash.set(contentHash, assetId);
      }

      packItems.push({
        assetId,
        name,
        sourcePath,
        mimeType,
        size: blob.size,
        category
      });

      totalAudioSize += blob.size;
    }

    await writeAssets(
      libraryDatabase,
      [...assetsToUpdate, ...newAssets]
    );

    const archiveName = archive.name.replace(/\.zip$/i, "");

    const pack: SamplePackRecord = {
      id: crypto.randomUUID(),
      name: archiveName || "Untitled sample pack",
      archiveName: archive.name,
      archiveHash,
      installedAt: new Date().toISOString(),
      items: packItems,
      totalAudioSize,
      newAssetsCount: newAssets.length,
      reusedAssetsCount,
      skippedCount: extracted.limits.skippedFiles
    };

    packDatabaseForWrite = await openPackDatabase();

    await writePack(
      packDatabaseForWrite,
      pack
    );

    return {
      pack,
      newAssetsCount: newAssets.length,
      reusedAssetsCount,
      skippedCount: extracted.limits.skippedFiles
    };
  } finally {
    libraryDatabase.close();
    packDatabaseForWrite?.close();
  }
}

export async function removeSamplePack(
  id: string
): Promise<void> {
  const database = await openPackDatabase();

  try {
    await deletePackRecord(database, id);
  } finally {
    database.close();
  }
}

export function formatSamplePackSize(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}