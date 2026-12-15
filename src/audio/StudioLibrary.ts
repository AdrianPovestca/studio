export type StudioLibraryMigrationReport = {
  alreadyMigrated: boolean;
  libraryAssetsIndexed: number;
  drumSamplesMigrated: number;
  pianoSamplesMigrated: number;
  audioFilesAdded: number;
  duplicateFilesLinked: number;
  skippedRecords: number;
};

export interface StudioDrumSampleMapping {
  id: string;
  assetId: string;
  lane: "kick" | "snare" | "hat";
  name: string;
  mimeType: string;
  size: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
  contentHash: string;
}

export interface StudioPianoSampleMapping {
  id: string;
  assetId: string;
  name: string;
  mimeType: string;
  size: number;
  rootMidi: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
  contentHash: string;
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

type LegacyDrumSample = {
  id: string;
  lane: "kick" | "snare" | "hat";
  name: string;
  mimeType: string;
  size: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
  blob: Blob;
};

type LegacyPianoSample = {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  rootMidi: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
  blob: Blob;
};

type ContentIndexEntry = {
  contentHash: string;
  assetId: string;
};

type MigrationMetadata = {
  key: string;
  completedAt: string;
  report: Omit<
    StudioLibraryMigrationReport,
    "alreadyMigrated"
  >;
};

type LibraryAssetInput = {
  name: string;
  mimeType: string;
  category: string;
  createdAt: string;
};

type DrumSampleInput = {
  lane: StudioDrumSampleMapping["lane"];
  name: string;
  mimeType: string;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
};

type PianoSampleInput = {
  name: string;
  mimeType: string;
  rootMidi: number;
  velocityMin: number;
  velocityMax: number;
  createdAt: string;
};

type RegisteredAsset = {
  assetId: string;
  contentHash: string;
  created: boolean;
};

type UnifiedStore =
  | "content-index"
  | "drum-samples"
  | "piano-samples"
  | "migration-meta";

const LOCAL_DATABASE_NAME = "studio-local-library";
const LOCAL_DATABASE_VERSION = 1;
const LOCAL_ASSET_STORE = "audio-assets";

const UNIFIED_DATABASE_NAME = "studio-unified-library";
const UNIFIED_DATABASE_VERSION = 1;

const CONTENT_INDEX_STORE = "content-index";
const DRUM_MAPPING_STORE = "drum-samples";
const PIANO_MAPPING_STORE = "piano-samples";
const MIGRATION_METADATA_STORE = "migration-meta";

const MIGRATION_KEY = "legacy-sample-migration-v1";

let initializationPromise: Promise<StudioLibraryMigrationReport> | null =
  null;

function openLocalDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      LOCAL_DATABASE_NAME,
      LOCAL_DATABASE_VERSION
    );

    request.onupgradeneeded = () => {
      const database = request.result;

      if (
        !database.objectStoreNames.contains(
          LOCAL_ASSET_STORE
        )
      ) {
        database.createObjectStore(
          LOCAL_ASSET_STORE,
          { keyPath: "id" }
        );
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
          new Error("Could not open the local audio library.")
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          "The local audio library is blocked by another browser tab."
        )
      );
    };
  });
}

function openUnifiedDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(
      UNIFIED_DATABASE_NAME,
      UNIFIED_DATABASE_VERSION
    );

    request.onupgradeneeded = () => {
      const database = request.result;

      const stores: Array<{
        name: UnifiedStore;
        keyPath: string;
      }> = [
        { name: CONTENT_INDEX_STORE, keyPath: "contentHash" },
        { name: DRUM_MAPPING_STORE, keyPath: "id" },
        { name: PIANO_MAPPING_STORE, keyPath: "id" },
        { name: MIGRATION_METADATA_STORE, keyPath: "key" }
      ];

      for (const store of stores) {
        if (!database.objectStoreNames.contains(store.name)) {
          database.createObjectStore(store.name, {
            keyPath: store.keyPath
          });
        }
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
          new Error("Could not open the unified Studio library.")
      );
    };

    request.onblocked = () => {
      reject(
        new Error(
          "The unified Studio library is blocked by another browser tab."
        )
      );
    };
  });
}

function readAll<T>(
  database: IDBDatabase,
  storeName: string
): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readonly"
    );

    const request = transaction
      .objectStore(storeName)
      .getAll();

    let records: T[] = [];

    request.onsuccess = () => {
      records = request.result as T[];
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(`Could not read ${storeName}.`)
      );
    };

    transaction.oncomplete = () => resolve(records);

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(`Could not read ${storeName}.`)
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(`Reading ${storeName} was interrupted.`)
      );
    };
  });
}

function readOne<T>(
  database: IDBDatabase,
  storeName: string,
  key: IDBValidKey
): Promise<T | null> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readonly"
    );

    const request = transaction
      .objectStore(storeName)
      .get(key);

    let record: T | null = null;

    request.onsuccess = () => {
      record = (request.result as T | undefined) || null;
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(`Could not read ${storeName}.`)
      );
    };

    transaction.oncomplete = () => resolve(record);

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(`Could not read ${storeName}.`)
      );
    };
  });
}

function writeOne<T>(
  database: IDBDatabase,
  storeName: string,
  record: T
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readwrite"
    );

    transaction.objectStore(storeName).put(record);

    transaction.oncomplete = () => resolve();

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(`Could not write to ${storeName}.`)
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(`Writing to ${storeName} was interrupted.`)
      );
    };
  });
}

function deleteOne(
  database: IDBDatabase,
  storeName: string,
  id: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(
      storeName,
      "readwrite"
    );

    transaction.objectStore(storeName).delete(id);

    transaction.oncomplete = () => resolve();

    transaction.onerror = () => {
      reject(
        transaction.error ||
          new Error(`Could not remove from ${storeName}.`)
      );
    };

    transaction.onabort = () => {
      reject(
        transaction.error ||
          new Error(`Removing from ${storeName} was interrupted.`)
      );
    };
  });
}

function hashBlob(blob: Blob): Promise<string> {
  if (
    typeof crypto === "undefined" ||
    !crypto.subtle
  ) {
    return Promise.reject(
      new Error(
        "Studio requires Web Crypto. Open the app through HTTPS or localhost."
      )
    );
  }

  return blob
    .arrayBuffer()
    .then((bytes) => crypto.subtle.digest("SHA-256", bytes))
    .then((digest) =>
      Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, "0"))
        .join("")
    );
}

async function readLegacyStore<T>(
  databaseName: string,
  storeName: string
): Promise<T[]> {
  const indexedDBWithDatabaseList = indexedDB as IDBFactory & {
    databases?: () => Promise<Array<{ name?: string }>>;
  };

  if (
    typeof indexedDBWithDatabaseList.databases === "function"
  ) {
    try {
      const databases =
        await indexedDBWithDatabaseList.databases();

      if (
        !databases.some(
          (database) => database.name === databaseName
        )
      ) {
        return [];
      }
    } catch {
      // Use direct database access as a fallback.
    }
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(databaseName);

    request.onsuccess = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(storeName)) {
        database.close();
        resolve([]);
        return;
      }

      const transaction = database.transaction(
        storeName,
        "readonly"
      );

      const readRequest = transaction
        .objectStore(storeName)
        .getAll();

      let records: T[] = [];

      readRequest.onsuccess = () => {
        records = readRequest.result as T[];
      };

      readRequest.onerror = () => {
        database.close();

        reject(
          readRequest.error ||
            new Error(`Could not read ${storeName}.`)
        );
      };

      transaction.oncomplete = () => {
        database.close();
        resolve(records);
      };

      transaction.onerror = () => {
        database.close();

        reject(
          transaction.error ||
            new Error(`Could not read ${storeName}.`)
        );
      };

      transaction.onabort = () => {
        database.close();

        reject(
          transaction.error ||
            new Error(`Reading ${storeName} was interrupted.`)
        );
      };
    };

    request.onerror = () => {
      reject(
        request.error ||
          new Error(`Could not open ${databaseName}.`)
      );
    };
  });
}

function isDrumLane(
  lane: unknown
): lane is StudioDrumSampleMapping["lane"] {
  return (
    lane === "kick" ||
    lane === "snare" ||
    lane === "hat"
  );
}

function normalizeVelocityRange(
  min: number,
  max: number
): { min: number; max: number } {
  if (
    Number.isInteger(min) &&
    Number.isInteger(max) &&
    min >= 1 &&
    max <= 127 &&
    min <= max
  ) {
    return { min, max };
  }

  return { min: 1, max: 127 };
}

async function indexExistingLibraryAssets(
  localDatabase: IDBDatabase,
  unifiedDatabase: IDBDatabase
): Promise<{
  assetIdByHash: Map<string, string>;
  indexed: number;
  skipped: number;
}> {
  const assets = await readAll<StoredLibraryAsset>(
    localDatabase,
    LOCAL_ASSET_STORE
  );

  const existingIds = new Set(
    assets.map((asset) => asset.id)
  );

  const assetIdByHash = new Map<string, string>();

  let indexed = 0;
  let skipped = 0;

  for (const asset of assets) {
    if (!(asset.blob instanceof Blob)) {
      skipped++;
      continue;
    }

    const contentHash =
      asset.contentHash || await hashBlob(asset.blob);

    if (!asset.contentHash) {
      await writeOne(localDatabase, LOCAL_ASSET_STORE, {
        ...asset,
        contentHash
      });
    }

    const existingIndex =
      await readOne<ContentIndexEntry>(
        unifiedDatabase,
        CONTENT_INDEX_STORE,
        contentHash
      );

    const existingIndexIsValid =
      existingIndex &&
      existingIds.has(existingIndex.assetId);

    const assetId = existingIndexIsValid
      ? existingIndex.assetId
      : asset.id;

    if (!existingIndexIsValid) {
      await writeOne(
        unifiedDatabase,
        CONTENT_INDEX_STORE,
        { contentHash, assetId }
      );
    }

    if (!assetIdByHash.has(contentHash)) {
      assetIdByHash.set(contentHash, assetId);
    }

    indexed++;
  }

  return {
    assetIdByHash,
    indexed,
    skipped
  };
}

async function registerAssetInOpenDatabases(
  localDatabase: IDBDatabase,
  unifiedDatabase: IDBDatabase,
  assetIdByHash: Map<string, string>,
  blob: Blob,
  input: LibraryAssetInput
): Promise<RegisteredAsset> {
  const contentHash = await hashBlob(blob);

  const existingAssetId = assetIdByHash.get(contentHash);

  if (existingAssetId) {
    return {
      assetId: existingAssetId,
      contentHash,
      created: false
    };
  }

  const indexed = await readOne<ContentIndexEntry>(
    unifiedDatabase,
    CONTENT_INDEX_STORE,
    contentHash
  );

  if (indexed) {
    const existingAsset = await readOne<StoredLibraryAsset>(
      localDatabase,
      LOCAL_ASSET_STORE,
      indexed.assetId
    );

    if (existingAsset) {
      assetIdByHash.set(contentHash, indexed.assetId);

      return {
        assetId: indexed.assetId,
        contentHash,
        created: false
      };
    }
  }

  const assetId = crypto.randomUUID();

  const asset: StoredLibraryAsset = {
    id: assetId,
    name: input.name,
    type: input.mimeType || blob.type || "audio/unknown",
    size: blob.size,
    category: input.category,
    favorite: false,
    createdAt: input.createdAt,
    blob,
    contentHash
  };

  await writeOne(
    localDatabase,
    LOCAL_ASSET_STORE,
    asset
  );

  await writeOne(
    unifiedDatabase,
    CONTENT_INDEX_STORE,
    { contentHash, assetId }
  );

  assetIdByHash.set(contentHash, assetId);

  return {
    assetId,
    contentHash,
    created: true
  };
}

async function registerMasterAsset(
  blob: Blob,
  input: LibraryAssetInput
): Promise<RegisteredAsset> {
  const localDatabase = await openLocalDatabase();
  let unifiedDatabase: IDBDatabase | null = null;

  try {
    unifiedDatabase = await openUnifiedDatabase();

    const indexed = await indexExistingLibraryAssets(
      localDatabase,
      unifiedDatabase
    );

    return await registerAssetInOpenDatabases(
      localDatabase,
      unifiedDatabase,
      indexed.assetIdByHash,
      blob,
      input
    );
  } finally {
    localDatabase.close();
    unifiedDatabase?.close();
  }
}

async function migrateDrumSamples(
  localDatabase: IDBDatabase,
  unifiedDatabase: IDBDatabase,
  assetIdByHash: Map<string, string>
): Promise<{
  migrated: number;
  added: number;
  duplicates: number;
  skipped: number;
}> {
  const [legacySamples, existingMappings] =
    await Promise.all([
      readLegacyStore<LegacyDrumSample>(
        "studio-sample-bank",
        "drum-samples"
      ),
      readAll<StudioDrumSampleMapping>(
        unifiedDatabase,
        DRUM_MAPPING_STORE
      )
    ]);

  const existingIds = new Set(
    existingMappings.map((sample) => sample.id)
  );

  let migrated = 0;
  let added = 0;
  let duplicates = 0;
  let skipped = 0;

  for (const sample of legacySamples) {
    if (
      !sample ||
      typeof sample.id !== "string" ||
      !isDrumLane(sample.lane) ||
      !(sample.blob instanceof Blob)
    ) {
      skipped++;
      continue;
    }

    if (existingIds.has(sample.id)) {
      continue;
    }

    const createdAt =
      sample.createdAt || new Date().toISOString();

    const mimeType =
      sample.mimeType ||
      sample.blob.type ||
      "audio/unknown";

    const asset = await registerAssetInOpenDatabases(
      localDatabase,
      unifiedDatabase,
      assetIdByHash,
      sample.blob,
      {
        name: sample.name || "Untitled drum sample",
        mimeType,
        category: "Drums",
        createdAt
      }
    );

    const velocity = normalizeVelocityRange(
      sample.velocityMin,
      sample.velocityMax
    );

    const mapping: StudioDrumSampleMapping = {
      id: sample.id,
      assetId: asset.assetId,
      lane: sample.lane,
      name: sample.name || "Untitled drum sample",
      mimeType,
      size: sample.blob.size,
      velocityMin: velocity.min,
      velocityMax: velocity.max,
      createdAt,
      contentHash: asset.contentHash
    };

    await writeOne(
      unifiedDatabase,
      DRUM_MAPPING_STORE,
      mapping
    );

    existingIds.add(sample.id);
    migrated++;

    if (asset.created) {
      added++;
    } else {
      duplicates++;
    }
  }

  return {
    migrated,
    added,
    duplicates,
    skipped
  };
}

async function migratePianoSamples(
  localDatabase: IDBDatabase,
  unifiedDatabase: IDBDatabase,
  assetIdByHash: Map<string, string>
): Promise<{
  migrated: number;
  added: number;
  duplicates: number;
  skipped: number;
}> {
  const [legacySamples, existingMappings] =
    await Promise.all([
      readLegacyStore<LegacyPianoSample>(
        "studio-piano-sampler",
        "piano-samples"
      ),
      readAll<StudioPianoSampleMapping>(
        unifiedDatabase,
        PIANO_MAPPING_STORE
      )
    ]);

  const existingIds = new Set(
    existingMappings.map((sample) => sample.id)
  );

  let migrated = 0;
  let added = 0;
  let duplicates = 0;
  let skipped = 0;

  for (const sample of legacySamples) {
    if (
      !sample ||
      typeof sample.id !== "string" ||
      !(sample.blob instanceof Blob)
    ) {
      skipped++;
      continue;
    }

    if (existingIds.has(sample.id)) {
      continue;
    }

    const createdAt =
      sample.createdAt || new Date().toISOString();

    const mimeType =
      sample.mimeType ||
      sample.blob.type ||
      "audio/wav";

    const asset = await registerAssetInOpenDatabases(
      localDatabase,
      unifiedDatabase,
      assetIdByHash,
      sample.blob,
      {
        name: sample.name || "Untitled piano sample",
        mimeType,
        category: "Keys",
        createdAt
      }
    );

    const velocity = normalizeVelocityRange(
      sample.velocityMin,
      sample.velocityMax
    );

    const rootMidi =
      Number.isInteger(sample.rootMidi) &&
      sample.rootMidi >= 21 &&
      sample.rootMidi <= 108
        ? sample.rootMidi
        : 60;

    const mapping: StudioPianoSampleMapping = {
      id: sample.id,
      assetId: asset.assetId,
      name: sample.name || "Untitled piano sample",
      mimeType,
      size: sample.blob.size,
      rootMidi,
      velocityMin: velocity.min,
      velocityMax: velocity.max,
      createdAt,
      contentHash: asset.contentHash
    };

    await writeOne(
      unifiedDatabase,
      PIANO_MAPPING_STORE,
      mapping
    );

    existingIds.add(sample.id);
    migrated++;

    if (asset.created) {
      added++;
    } else {
      duplicates++;
    }
  }

  return {
    migrated,
    added,
    duplicates,
    skipped
  };
}

async function runMigration(): Promise<StudioLibraryMigrationReport> {
  if (typeof indexedDB === "undefined") {
    throw new Error(
      "This browser does not support IndexedDB."
    );
  }

  const localDatabase = await openLocalDatabase();
  let unifiedDatabase: IDBDatabase | null = null;

  try {
    unifiedDatabase = await openUnifiedDatabase();

    const previousMetadata =
      await readOne<MigrationMetadata>(
        unifiedDatabase,
        MIGRATION_METADATA_STORE,
        MIGRATION_KEY
      );

    const libraryResult = await indexExistingLibraryAssets(
      localDatabase,
      unifiedDatabase
    );

    const drumResult = await migrateDrumSamples(
      localDatabase,
      unifiedDatabase,
      libraryResult.assetIdByHash
    );

    const pianoResult = await migratePianoSamples(
      localDatabase,
      unifiedDatabase,
      libraryResult.assetIdByHash
    );

    const report: Omit<
      StudioLibraryMigrationReport,
      "alreadyMigrated"
    > = {
      libraryAssetsIndexed: libraryResult.indexed,
      drumSamplesMigrated: drumResult.migrated,
      pianoSamplesMigrated: pianoResult.migrated,
      audioFilesAdded:
        drumResult.added + pianoResult.added,
      duplicateFilesLinked:
        drumResult.duplicates + pianoResult.duplicates,
      skippedRecords:
        libraryResult.skipped +
        drumResult.skipped +
        pianoResult.skipped
    };

    await writeOne<MigrationMetadata>(
      unifiedDatabase,
      MIGRATION_METADATA_STORE,
      {
        key: MIGRATION_KEY,
        completedAt: new Date().toISOString(),
        report
      }
    );

    return {
      alreadyMigrated: Boolean(previousMetadata),
      ...report
    };
  } finally {
    localDatabase.close();
    unifiedDatabase?.close();
  }
}

export function initializeStudioLibrary(): Promise<StudioLibraryMigrationReport> {
  if (!initializationPromise) {
    initializationPromise = runMigration().catch(
      (error: unknown) => {
        initializationPromise = null;
        throw error;
      }
    );
  }

  return initializationPromise;
}

export async function getStudioAudioBlob(
  assetId: string
): Promise<Blob | null> {
  const database = await openLocalDatabase();

  try {
    const asset = await readOne<StoredLibraryAsset>(
      database,
      LOCAL_ASSET_STORE,
      assetId
    );

    return asset?.blob || null;
  } finally {
    database.close();
  }
}

export async function listDrumSampleMappings(): Promise<
  StudioDrumSampleMapping[]
> {
  const database = await openUnifiedDatabase();

  try {
    return (await readAll<StudioDrumSampleMapping>(
      database,
      DRUM_MAPPING_STORE
    )).sort((a, b) => {
      if (a.lane !== b.lane) {
        return a.lane.localeCompare(b.lane);
      }

      return a.createdAt.localeCompare(b.createdAt);
    });
  } finally {
    database.close();
  }
}

export async function registerDrumSample(
  blob: Blob,
  input: DrumSampleInput
): Promise<{
  mapping: StudioDrumSampleMapping;
  created: boolean;
}> {
  await initializeStudioLibrary();

  const asset = await registerMasterAsset(blob, {
    name: input.name,
    mimeType: input.mimeType,
    category: "Drums",
    createdAt: input.createdAt
  });

  const database = await openUnifiedDatabase();

  try {
    const existing = await readAll<StudioDrumSampleMapping>(
      database,
      DRUM_MAPPING_STORE
    );

    const duplicate = existing.find(
      (sample) =>
        sample.assetId === asset.assetId &&
        sample.lane === input.lane &&
        sample.velocityMin === input.velocityMin &&
        sample.velocityMax === input.velocityMax
    );

    if (duplicate) {
      return {
        mapping: duplicate,
        created: false
      };
    }

    const mapping: StudioDrumSampleMapping = {
      id: crypto.randomUUID(),
      assetId: asset.assetId,
      lane: input.lane,
      name: input.name,
      mimeType: input.mimeType,
      size: blob.size,
      velocityMin: input.velocityMin,
      velocityMax: input.velocityMax,
      createdAt: input.createdAt,
      contentHash: asset.contentHash
    };

    await writeOne(
      database,
      DRUM_MAPPING_STORE,
      mapping
    );

    return {
      mapping,
      created: true
    };
  } finally {
    database.close();
  }
}

export async function removeDrumSampleMapping(
  id: string
): Promise<void> {
  const database = await openUnifiedDatabase();

  try {
    await deleteOne(database, DRUM_MAPPING_STORE, id);
  } finally {
    database.close();
  }
}

export async function listPianoSampleMappings(): Promise<
  StudioPianoSampleMapping[]
> {
  const database = await openUnifiedDatabase();

  try {
    return (await readAll<StudioPianoSampleMapping>(
      database,
      PIANO_MAPPING_STORE
    )).sort(
      (a, b) =>
        a.rootMidi - b.rootMidi ||
        a.velocityMin - b.velocityMin ||
        a.name.localeCompare(b.name)
    );
  } finally {
    database.close();
  }
}

export async function registerPianoSample(
  blob: Blob,
  input: PianoSampleInput
): Promise<{
  mapping: StudioPianoSampleMapping;
  created: boolean;
}> {
  await initializeStudioLibrary();

  const asset = await registerMasterAsset(blob, {
    name: input.name,
    mimeType: input.mimeType,
    category: "Keys",
    createdAt: input.createdAt
  });

  const database = await openUnifiedDatabase();

  try {
    const existing = await readAll<StudioPianoSampleMapping>(
      database,
      PIANO_MAPPING_STORE
    );

    const duplicate = existing.find(
      (sample) =>
        sample.assetId === asset.assetId &&
        sample.rootMidi === input.rootMidi &&
        sample.velocityMin === input.velocityMin &&
        sample.velocityMax === input.velocityMax
    );

    if (duplicate) {
      return {
        mapping: duplicate,
        created: false
      };
    }

    const mapping: StudioPianoSampleMapping = {
      id: crypto.randomUUID(),
      assetId: asset.assetId,
      name: input.name,
      mimeType: input.mimeType,
      size: blob.size,
      rootMidi: input.rootMidi,
      velocityMin: input.velocityMin,
      velocityMax: input.velocityMax,
      createdAt: input.createdAt,
      contentHash: asset.contentHash
    };

    await writeOne(
      database,
      PIANO_MAPPING_STORE,
      mapping
    );

    return {
      mapping,
      created: true
    };
  } finally {
    database.close();
  }
}

export async function removePianoSampleMapping(
  id: string
): Promise<void> {
  const database = await openUnifiedDatabase();

  try {
    await deleteOne(database, PIANO_MAPPING_STORE, id);
  } finally {
    database.close();
  }
}