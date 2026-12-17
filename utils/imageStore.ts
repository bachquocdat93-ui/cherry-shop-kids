import { compressImageBlob } from './imageCompression';
import { generateUniqueId } from './helpers';

const DATABASE_NAME = 'cherry-shop-image-storage';
const DATABASE_VERSION = 2;
const IMAGE_STORE_NAME = 'images';
const LOCAL_IMAGE_PREFIX = 'idb-image:';
const MIGRATION_FLAG = 'image_storage_migration_v1';
const IMAGE_DATA_KEYS = [
  'revenueData',
  'consignmentData',
  'shopInventoryData',
  'customersInfoData'
];

interface StoredImage {
  id: string;
  blob: Blob;
  remoteUrl?: string;
}

export interface LocalImageMigrationResult {
  value: unknown;
  changed: boolean;
}

let databasePromise: Promise<IDBDatabase> | null = null;
let migrationPromise: Promise<void> | null = null;
const remoteImagePromises = new Map<string, Promise<string>>();

const openDatabase = (): Promise<IDBDatabase> => {
  if (databasePromise) return databasePromise;
  if (!window.indexedDB) return Promise.reject(new Error('Trình duyệt không hỗ trợ IndexedDB để lưu ảnh.'));

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    let wasBlocked = false;
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(IMAGE_STORE_NAME)) {
        const store = database.createObjectStore(IMAGE_STORE_NAME, { keyPath: 'id' });
        store.createIndex('remoteUrl', 'remoteUrl', { unique: false });
      } else {
        const store = request.transaction?.objectStore(IMAGE_STORE_NAME);
        if (store && !store.indexNames.contains('remoteUrl')) {
          store.createIndex('remoteUrl', 'remoteUrl', { unique: false });
        }
      }
    };
    request.onsuccess = () => {
      if (wasBlocked) {
        request.result.close();
        return;
      }
      request.result.onversionchange = () => {
        request.result.close();
        databasePromise = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Không thể mở kho lưu ảnh.'));
    request.onblocked = () => {
      wasBlocked = true;
      reject(new Error('Kho ảnh đang được dùng ở thẻ khác. Hãy tải lại trang rồi thử lại.'));
    };
  }).catch(error => {
    databasePromise = null;
    throw error;
  });

  return databasePromise;
};

const storeImageBlob = async (blob: Blob, remoteUrl?: string): Promise<string> => {
  const database = await openDatabase();
  const id = generateUniqueId();
  const transaction = database.transaction(IMAGE_STORE_NAME, 'readwrite');
  transaction.objectStore(IMAGE_STORE_NAME).put({ id, blob, remoteUrl } satisfies StoredImage);

  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Không thể lưu ảnh vào IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Đã hủy lưu ảnh vào IndexedDB.'));
  });

  return `${LOCAL_IMAGE_PREFIX}${id}`;
};

export const storeCompressedImageFile = async (file: File): Promise<string> => {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Ảnh quá lớn. Vui lòng chọn ảnh nhỏ hơn 5MB.');
  }
  return storeImageBlob(await compressImageBlob(file));
};

export const isLocalImageReference = (value: string): boolean => value.startsWith(LOCAL_IMAGE_PREFIX);

export const getLocalImageBlob = async (imageReference: string): Promise<Blob> => {
  if (!isLocalImageReference(imageReference)) {
    throw new Error('Tham chiếu ảnh IndexedDB không hợp lệ.');
  }

  const database = await openDatabase();
  const transaction = database.transaction(IMAGE_STORE_NAME, 'readonly');
  const request = transaction.objectStore(IMAGE_STORE_NAME).get(imageReference.slice(LOCAL_IMAGE_PREFIX.length));

  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      const record = request.result as StoredImage | undefined;
      if (record?.blob) resolve(record.blob);
      else reject(new Error('Không tìm thấy ảnh trong IndexedDB. Hãy chọn lại ảnh trước khi đồng bộ.'));
    };
    request.onerror = () => reject(request.error || new Error('Không thể đọc ảnh từ IndexedDB.'));
  });
};

export const getCachedRemoteImageReference = async (remoteUrl: string): Promise<string | undefined> => {
  const database = await openDatabase();
  const transaction = database.transaction(IMAGE_STORE_NAME, 'readonly');
  const request = transaction.objectStore(IMAGE_STORE_NAME).index('remoteUrl').get(remoteUrl);

  return new Promise((resolve, reject) => {
    request.onsuccess = () => {
      const record = request.result as StoredImage | undefined;
      resolve(record ? `${LOCAL_IMAGE_PREFIX}${record.id}` : undefined);
    };
    request.onerror = () => reject(request.error || new Error('Không thể tìm ảnh đã lưu ngoại tuyến.'));
  });
};

export const cacheRemoteImage = (remoteUrl: string): Promise<string> => {
  let pending = remoteImagePromises.get(remoteUrl);
  if (!pending) {
    pending = (async () => {
      const existingReference = await getCachedRemoteImageReference(remoteUrl);
      if (existingReference) return existingReference;

      const response = await fetch(remoteUrl);
      if (!response.ok) throw new Error(`Không thể tải ảnh từ Cloud (${response.status}).`);
      return storeImageBlob(await response.blob(), remoteUrl);
    })().finally(() => remoteImagePromises.delete(remoteUrl));
    remoteImagePromises.set(remoteUrl, pending);
  }
  return pending;
};

const migrateImageData = async (
  value: unknown,
  storedImages: Map<string, Promise<string>>
): Promise<LocalImageMigrationResult> => {
  if (Array.isArray(value)) {
    const migrated = await Promise.all(value.map(item => migrateImageData(item, storedImages)));
    return {
      value: migrated.map(item => item.value),
      changed: migrated.some(item => item.changed)
    };
  }
  if (!value || typeof value !== 'object') return { value, changed: false };

  const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => {
    if (key === 'imageUrl' && typeof item === 'string' && item.startsWith('data:image/')) {
      let storedImage = storedImages.get(item);
      if (!storedImage) {
        storedImage = fetch(item)
          .then(response => {
            if (!response.ok) throw new Error('Không thể đọc ảnh Base64 cũ để chuyển đổi.');
            return response.blob();
          })
          .then(compressImageBlob)
          .then(storeImageBlob);
        storedImages.set(item, storedImage);
      }
      return [key, await storedImage, true] as const;
    }

    const migrated = await migrateImageData(item, storedImages);
    return [key, migrated.value, migrated.changed] as const;
  }));

  return {
    value: Object.fromEntries(entries.map(([key, item]) => [key, item])),
    changed: entries.some(([, , changed]) => changed)
  };
};

export const linkLocalImageToRemoteUrl = async (
  imageReference: string,
  remoteUrl: string
): Promise<void> => {
  if (!isLocalImageReference(imageReference)) return;

  const database = await openDatabase();
  const transaction = database.transaction(IMAGE_STORE_NAME, 'readwrite');
  const store = transaction.objectStore(IMAGE_STORE_NAME);
  const request = store.get(imageReference.slice(LOCAL_IMAGE_PREFIX.length));

  await new Promise<void>((resolve, reject) => {
    request.onsuccess = () => {
      const record = request.result as StoredImage | undefined;
      if (!record) {
        reject(new Error('Không tìm thấy ảnh cục bộ để liên kết với ảnh Cloud.'));
        return;
      }
      store.put({ ...record, remoteUrl });
    };
    request.onerror = () => reject(request.error || new Error('Không thể liên kết ảnh cục bộ với Cloud.'));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Không thể lưu liên kết ảnh Cloud.'));
    transaction.onabort = () => reject(transaction.error || new Error('Đã hủy liên kết ảnh Cloud.'));
  });
};

export const localizeCachedRemoteImageData = async (
  value: unknown
): Promise<LocalImageMigrationResult> => {
  if (Array.isArray(value)) {
    const migrated = await Promise.all(value.map(item => localizeCachedRemoteImageData(item)));
    return {
      value: migrated.map(item => item.value),
      changed: migrated.some(item => item.changed)
    };
  }
  if (!value || typeof value !== 'object') return { value, changed: false };

  const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => {
    if (key === 'imageUrl' && typeof item === 'string' && /^https?:\/\//i.test(item)) {
      const cachedReference = await getCachedRemoteImageReference(item);
      return [key, cachedReference || item, !!cachedReference] as const;
    }

    const migrated = await localizeCachedRemoteImageData(item);
    return [key, migrated.value, migrated.changed] as const;
  }));

  return {
    value: Object.fromEntries(entries.map(([key, item]) => [key, item])),
    changed: entries.some(([, , changed]) => changed)
  };
};

export const localizeInlineImageData = (
  value: unknown
): Promise<LocalImageMigrationResult> => migrateImageData(value, new Map());

const runLegacyImageMigration = async (): Promise<void> => {
  const changedKeys: string[] = [];

  if (localStorage.getItem(MIGRATION_FLAG) !== 'true') {
    const storedImages = new Map<string, Promise<string>>();
    for (const key of IMAGE_DATA_KEYS) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;

      const migration = await migrateImageData(JSON.parse(raw), storedImages);
      if (!migration.changed) continue;

      localStorage.setItem(key, JSON.stringify(migration.value));
      changedKeys.push(key);
    }

    localStorage.setItem(MIGRATION_FLAG, 'true');
  }

  await pruneUnreferencedLocalImages();
  changedKeys.forEach(key => {
    window.dispatchEvent(new CustomEvent('local-data-change', { detail: { key } }));
  });
};

const collectLocalImageReferences = (value: unknown, references: Set<string>): void => {
  if (Array.isArray(value)) {
    value.forEach(item => collectLocalImageReferences(item, references));
    return;
  }
  if (!value || typeof value !== 'object') return;

  for (const [key, item] of Object.entries(value)) {
    if (key === 'imageUrl' && typeof item === 'string' && isLocalImageReference(item)) {
      references.add(item.slice(LOCAL_IMAGE_PREFIX.length));
    } else {
      collectLocalImageReferences(item, references);
    }
  }
};

const collectRemoteImageReferences = (value: unknown, references: Set<string>): void => {
  if (Array.isArray(value)) {
    value.forEach(item => collectRemoteImageReferences(item, references));
    return;
  }
  if (!value || typeof value !== 'object') return;

  for (const [key, item] of Object.entries(value)) {
    if (key === 'imageUrl' && typeof item === 'string' && /^https?:\/\//i.test(item)) {
      references.add(item);
    } else {
      collectRemoteImageReferences(item, references);
    }
  }
};

const pruneUnreferencedLocalImages = async (): Promise<void> => {
  const referencedImages = new Set<string>();
  const referencedRemoteImages = new Set<string>();
  for (const key of IMAGE_DATA_KEYS) {
    const raw = localStorage.getItem(key);
    if (raw) {
      const value = JSON.parse(raw);
      collectLocalImageReferences(value, referencedImages);
      collectRemoteImageReferences(value, referencedRemoteImages);
    }
  }

  const database = await openDatabase();
  const transaction = database.transaction(IMAGE_STORE_NAME, 'readwrite');
  const store = transaction.objectStore(IMAGE_STORE_NAME);
  const request = store.getAll();

  await new Promise<void>((resolve, reject) => {
    request.onsuccess = () => {
      const records = request.result as StoredImage[];
      records.forEach(record => {
        if (!referencedImages.has(record.id) &&
          (!record.remoteUrl || !referencedRemoteImages.has(record.remoteUrl))) {
          store.delete(record.id);
        }
      });
    };
    request.onerror = () => reject(request.error || new Error('Không thể kiểm tra ảnh cục bộ không còn sử dụng.'));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Không thể dọn kho ảnh cục bộ.'));
    transaction.onabort = () => reject(transaction.error || new Error('Đã hủy dọn kho ảnh cục bộ.'));
  });
};

export const migrateLegacyLocalImages = (): Promise<void> => {
  if (!migrationPromise) {
    migrationPromise = runLegacyImageMigration().catch(error => {
      migrationPromise = null;
      throw error;
    });
  }
  return migrationPromise;
};

export const deleteLocalImage = async (imageReference: string): Promise<void> => {
  if (!isLocalImageReference(imageReference)) return;

  const database = await openDatabase();
  const transaction = database.transaction(IMAGE_STORE_NAME, 'readwrite');
  transaction.objectStore(IMAGE_STORE_NAME).delete(imageReference.slice(LOCAL_IMAGE_PREFIX.length));

  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error('Không thể xóa ảnh khỏi IndexedDB.'));
    transaction.onabort = () => reject(transaction.error || new Error('Đã hủy xóa ảnh khỏi IndexedDB.'));
  });
};
