import { unzip } from "fflate";

import {
  initializeStudioLibrary,
  registerStudioAudioAssets
} from "./StudioLibrary";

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

type ArchiveLimits = {
  acceptedFiles: number;
  extractedBytes: number;
  skippedFiles: number;
};

type ExtractedArchive = {
  files: Record<string, Uint8Array>;
  limits: ArchiveLimits;
};

type PreparedAudioFile = {
  sourcePath: string;
  name: string;
  mimeType: string;
  category: SampleCategory;
  blob: Blob;
};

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

/* =========================================================
   PACK DATABASE
========================================================= */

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

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error("Loading installed sample packs was interrupted.")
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

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error("Removing the sample pack was interrupted.")
      );
    };
  });
}

/* =========================================================
   HASHING
========================================================= */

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

/* =========================================================
   FILE HELPERS
========================================================= */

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

  if (
    !filename ||
    filename === "." ||
    filename === ".."
  ) {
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

function copyToArrayBuffer(
  bytes: Uint8Array
): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);

  copy.set(bytes);

  return copy.buffer;
}

/* =========================================================
   ZIP EXTRACTION
========================================================= */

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

  const files = await new Promise<
    Record<string, Uint8Array>
  >((resolve, reject) => {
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
  });

  return {
    files,
    limits
  };
}

/* =========================================================
   PUBLIC SAMPLE PACK API
========================================================= */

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

/**
 * Imports audio files from a ZIP archive.
 *
 * Audio Blobs are registered only through StudioLibrary.
 * This module stores pack metadata and references, not audio assets.
 */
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
    const installedPacks = await readAllPacks(
      packDatabase
    );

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

  const preparedFiles: PreparedAudioFile[] = entries.map(
    ([sourcePath, bytes]) => {
      const name = getSafeFilename(sourcePath);
      const mimeType = getMimeType(name);
      const category = detectCategory(sourcePath);

      const blob = new Blob(
        [copyToArrayBuffer(bytes)],
        { type: mimeType }
      );

      return {
        sourcePath,
        name,
        mimeType,
        category,
        blob
      };
    }
  );

  /*
   * All extracted audio files are registered through the
   * central StudioLibrary API. Hashing and deduplication happen
   * there, not inside SamplePackManager.
   */
  const registrations = await registerStudioAudioAssets(
    preparedFiles.map((file) => ({
      blob: file.blob,
      name: file.name,
      mimeType: file.mimeType,
      category: file.category,
      createdAt: new Date().toISOString()
    }))
  );

  if (registrations.length !== preparedFiles.length) {
    throw new Error(
      "The audio library did not register every extracted file."
    );
  }

  let newAssetsCount = 0;
  let reusedAssetsCount = 0;
  let totalAudioSize = 0;

  const packItems: SamplePackItem[] = preparedFiles.map(
    (file, index) => {
      const registration = registrations[index];

      if (!registration) {
        throw new Error(
          `Could not register "${file.name}" from the sample pack.`
        );
      }

      if (registration.created) {
        newAssetsCount++;
      } else {
        reusedAssetsCount++;
      }

      totalAudioSize += file.blob.size;

      return {
        assetId: registration.assetId,
        name: file.name,
        sourcePath: file.sourcePath,
        mimeType: file.mimeType,
        size: file.blob.size,
        category: file.category
      };
    }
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
    newAssetsCount,
    reusedAssetsCount,
    skippedCount: extracted.limits.skippedFiles
  };

  const packDatabaseForWrite = await openPackDatabase();

  try {
    await writePack(
      packDatabaseForWrite,
      pack
    );
  } finally {
    packDatabaseForWrite.close();
  }

  return {
    pack,
    newAssetsCount,
    reusedAssetsCount,
    skippedCount: extracted.limits.skippedFiles
  };
}

/**
 * Removes only the pack record.
 *
 * The audio assets are deliberately retained in Sound Library.
 * Safe asset deletion is handled separately by StudioDataIntegrity.
 */
export async function removeSamplePack(
  id: string
): Promise<void> {
  if (!id.trim()) {
    throw new Error("A sample pack ID is required.");
  }

  const database = await openPackDatabase();

  try {
    const packs = await readAllPacks(database);
    const packExists = packs.some((pack) => pack.id === id);

    if (!packExists) {
      throw new Error(
        "This sample pack no longer exists."
      );
    }

    await deletePackRecord(database, id);
  } finally {
    database.close();
  }
}

export function formatSamplePackSize(
  bytes: number
): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }

  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`;
  }

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}