/* =========================================================
   STUDIO — IMPORT PROTECTION
   Validates audio files and checks browser storage capacity
   before writing assets to IndexedDB.
========================================================= */

export interface StudioImportCandidate {
  blob: Blob;
  name: string;
  mimeType?: string;
}

export interface StudioImportAssessment {
  fileCount: number;
  totalBytes: number;
  estimatedAdditionalBytes: number;
  remainingBytes: number | null;
  quotaBytes: number | null;
  persistent: boolean | null;
  warnings: string[];
}

export interface StudioImportLimits {
  maxFiles?: number;
  maxSingleFileBytes?: number;
  maxTotalBytes?: number;
}

const MAX_FILES = 2000;
const MAX_SINGLE_FILE_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_BYTES = 3 * 1024 * 1024 * 1024;

const STORAGE_RESERVE_MIN = 16 * 1024 * 1024;
const STORAGE_RESERVE_MAX = 128 * 1024 * 1024;
const STORAGE_RESERVE_RATIO = 0.03;

const STORAGE_WRITE_OVERHEAD = 1.1;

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

type StorageEstimate = {
  usage?: number;
  quota?: number;
};

type BrowserStorage = {
  estimate?: () => Promise<StorageEstimate>;
  persisted?: () => Promise<boolean>;
};

/* =========================================================
   GENERAL HELPERS
========================================================= */

function getExtension(name: string): string {
  const filename = name
    .split(/[\\/]/)
    .pop() || "";

  const index = filename.lastIndexOf(".");

  if (index < 0) {
    return "";
  }

  return filename.slice(index + 1).toLowerCase();
}

function getBrowserStorage(): BrowserStorage | null {
  if (
    typeof navigator === "undefined" ||
    !("storage" in navigator)
  ) {
    return null;
  }

  return navigator.storage as BrowserStorage;
}

function isValidByteValue(
  value: unknown
): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= 0
  );
}

function isQuotaExceeded(error: unknown): boolean {
  if (
    typeof DOMException !== "undefined" &&
    error instanceof DOMException &&
    error.name === "QuotaExceededError"
  ) {
    return true;
  }

  if (
    typeof error === "object" &&
    error !== null &&
    "name" in error
  ) {
    return (
      (error as { name?: string }).name ===
      "QuotaExceededError"
    );
  }

  return false;
}

/* =========================================================
   AUDIO SIGNATURE VALIDATION
========================================================= */

async function validateAudioSignature(
  blob: Blob,
  name: string
): Promise<void> {
  const extension = getExtension(name);

  if (!SUPPORTED_AUDIO_EXTENSIONS.has(extension)) {
    /*
     * Other browser-supported audio MIME types are allowed
     * in the general Sound Library.
     */
    return;
  }

  const header = new Uint8Array(
    await blob.slice(0, 16).arrayBuffer()
  );

  const ascii = (start: number, length: number) =>
    String.fromCharCode(
      ...header.slice(start, start + length)
    );

  let valid = false;

  switch (extension) {
    case "wav":
    case "wave":
      valid =
        header.length >= 12 &&
        (
          ascii(0, 4) === "RIFF" ||
          ascii(0, 4) === "RF64"
        ) &&
        ascii(8, 4) === "WAVE";
      break;

    case "aif":
    case "aiff":
    case "aifc":
      valid =
        header.length >= 12 &&
        ascii(0, 4) === "FORM" &&
        (
          ascii(8, 4) === "AIFF" ||
          ascii(8, 4) === "AIFC"
        );
      break;

    case "mp3":
      valid =
        (
          header.length >= 3 &&
          ascii(0, 3) === "ID3"
        ) ||
        (
          header.length >= 2 &&
          header[0] === 0xff &&
          (header[1] & 0xe0) === 0xe0
        );
      break;

    case "ogg":
      valid =
        header.length >= 4 &&
        ascii(0, 4) === "OggS";
      break;

    case "flac":
      valid =
        header.length >= 4 &&
        ascii(0, 4) === "fLaC";
      break;

    case "m4a":
      valid =
        header.length >= 8 &&
        ascii(4, 4) === "ftyp";
      break;

    default:
      valid = true;
  }

  if (!valid) {
    throw new Error(
      `"${name}" does not have a valid ${extension.toUpperCase()} audio file signature. The file was not imported.`
    );
  }
}

/* =========================================================
   VALIDATE CANDIDATES
========================================================= */

async function validateCandidates(
  candidates: StudioImportCandidate[],
  limits: StudioImportLimits
): Promise<number> {
  const maxFiles = limits.maxFiles ?? MAX_FILES;

  const maxSingleFileBytes =
    limits.maxSingleFileBytes ??
    MAX_SINGLE_FILE_BYTES;

  const maxTotalBytes =
    limits.maxTotalBytes ??
    MAX_TOTAL_BYTES;

  if (candidates.length === 0) {
    throw new Error(
      "No audio files were selected for import."
    );
  }

  if (candidates.length > maxFiles) {
    throw new Error(
      `This import contains ${candidates.length} files. The maximum supported batch is ${maxFiles}.`
    );
  }

  let totalBytes = 0;

  for (const candidate of candidates) {
    if (
      !candidate ||
      !(candidate.blob instanceof Blob)
    ) {
      throw new Error(
        "An import entry is not a valid audio Blob."
      );
    }

    const name = candidate.name.trim();

    if (!name) {
      throw new Error(
        "An imported audio file has no valid name."
      );
    }

    if (name.length > 240) {
      throw new Error(
        `"${name.slice(0, 60)}..." has a file name longer than 240 characters.`
      );
    }

    if (candidate.blob.size === 0) {
      throw new Error(
        `"${name}" is empty and cannot be imported.`
      );
    }

    if (candidate.blob.size > maxSingleFileBytes) {
      throw new Error(
        `"${name}" exceeds the maximum supported audio size of ${Math.round(maxSingleFileBytes / 1024 / 1024)} MB.`
      );
    }

    const mimeType = (
      candidate.mimeType ||
      candidate.blob.type ||
      ""
    ).toLowerCase();

    const extension = getExtension(name);

    const hasSupportedExtension =
      SUPPORTED_AUDIO_EXTENSIONS.has(extension);

    const hasAudioMimeType =
      mimeType.startsWith("audio/");

    if (
      !hasSupportedExtension &&
      !hasAudioMimeType
    ) {
      throw new Error(
        `"${name}" does not appear to be a supported audio file.`
      );
    }

    await validateAudioSignature(
      candidate.blob,
      name
    );

    totalBytes += candidate.blob.size;

    if (
      !Number.isSafeInteger(totalBytes) ||
      totalBytes > maxTotalBytes
    ) {
      throw new Error(
        `The selected audio files exceed the maximum batch size of ${Math.round(maxTotalBytes / 1024 / 1024)} MB. Import a smaller batch.`
      );
    }
  }

  return totalBytes;
}

/* =========================================================
   STORAGE CAPACITY CHECK
========================================================= */

function calculateStorageReserve(
  quotaBytes: number
): number {
  return Math.min(
    STORAGE_RESERVE_MAX,
    Math.max(
      STORAGE_RESERVE_MIN,
      quotaBytes * STORAGE_RESERVE_RATIO
    )
  );
}

/**
 * Validates all files before any master asset is written.
 *
 * The storage estimate is browser-provided and approximate.
 * A reserve is kept for project data and normal application use.
 */
export async function protectStudioImport(
  candidates: StudioImportCandidate[],
  limits: StudioImportLimits = {}
): Promise<StudioImportAssessment> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle
  ) {
    throw new Error(
      "Studio requires Web Crypto to validate and deduplicate audio. Use HTTPS or localhost."
    );
  }

  const totalBytes = await validateCandidates(
    candidates,
    limits
  );

  const estimatedAdditionalBytes = Math.ceil(
    totalBytes * STORAGE_WRITE_OVERHEAD
  );

  const warnings: string[] = [];

  const storage = getBrowserStorage();

  let usageBytes: number | null = null;
  let quotaBytes: number | null = null;
  let remainingBytes: number | null = null;

  let persistent: boolean | null = null;

  if (storage?.estimate) {
    try {
      const estimate = await storage.estimate();

      usageBytes = isValidByteValue(estimate.usage)
        ? estimate.usage
        : null;

      quotaBytes = isValidByteValue(estimate.quota)
        ? estimate.quota
        : null;

      if (
        usageBytes !== null &&
        quotaBytes !== null
      ) {
        remainingBytes = Math.max(
          0,
          quotaBytes - usageBytes
        );

        const reserve = calculateStorageReserve(
          quotaBytes
        );

        const requiredBytes =
          estimatedAdditionalBytes + reserve;

        if (remainingBytes < requiredBytes) {
          const requiredMb = (
            requiredBytes /
            1024 /
            1024
          ).toFixed(1);

          const remainingMb = (
            remainingBytes /
            1024 /
            1024
          ).toFixed(1);

          throw new Error(
            `Import stopped because browser storage is too low. Estimated free space: ${remainingMb} MB. Required space including safety reserve: ${requiredMb} MB. Create a backup or free storage before importing.`
          );
        }
      } else {
        warnings.push(
          "The browser could not provide a complete storage estimate."
        );
      }
    } catch (error) {
      if (error instanceof Error && error.message.startsWith("Import stopped")) {
        throw error;
      }

      warnings.push(
        "Storage availability could not be checked. The browser will still enforce its own storage quota."
      );

      console.warn(
        "Studio could not estimate browser storage:",
        error
      );
    }
  } else {
    warnings.push(
      "This browser does not support storage estimates."
    );
  }

  if (storage?.persisted) {
    try {
      persistent = await storage.persisted();

      if (!persistent) {
        warnings.push(
          "Persistent storage is not enabled. Consider enabling it in Settings → Storage."
        );
      }
    } catch {
      warnings.push(
        "Persistent storage status could not be checked."
      );
    }
  }

  return {
    fileCount: candidates.length,
    totalBytes,
    estimatedAdditionalBytes,
    remainingBytes,
    quotaBytes,
    persistent,
    warnings
  };
}

/* =========================================================
   NORMALIZE STORAGE ERRORS
========================================================= */

export function getStudioImportError(
  error: unknown
): Error {
  if (isQuotaExceeded(error)) {
    return new Error(
      "The browser ran out of storage while importing audio. Some earlier files in this batch may already have been saved. Create a backup, free storage and retry only the files that were not imported."
    );
  }

  if (error instanceof Error) {
    return error;
  }

  return new Error(
    "An unknown error occurred while importing audio."
  );
}