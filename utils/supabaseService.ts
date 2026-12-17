import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { compressImageBlob } from './imageCompression';
import {
  getLocalImageBlob,
  isLocalImageReference,
  linkLocalImageToRemoteUrl,
  localizeCachedRemoteImageData,
  localizeInlineImageData
} from './imageStore';

const IMAGE_BUCKET = 'shop-images';
const IMAGE_FOLDER = 'shop-data';

const uploadImageBlob = async (blob: Blob, supabase: SupabaseClient, compress: boolean): Promise<string> => {
  const compressedImage = compress ? await compressImageBlob(blob) : blob;
  const imageHash = await crypto.subtle.digest('SHA-256', await compressedImage.arrayBuffer());
  const hash = Array.from(new Uint8Array(imageHash), byte => byte.toString(16).padStart(2, '0')).join('');
  const path = `${IMAGE_FOLDER}/${hash}.webp`;
  const { error } = await supabase.storage
    .from(IMAGE_BUCKET)
    .upload(path, compressedImage, {
      cacheControl: '31536000',
      contentType: 'image/webp',
      upsert: false
    });

  const alreadyUploaded = error && String(error.statusCode) === '409';
  if (error && !alreadyUploaded) {
    throw error;
  }

  return supabase.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
};

const uploadImageReference = async (
  imageReference: string,
  supabase: SupabaseClient
): Promise<string> => {
  if (isLocalImageReference(imageReference)) {
    return uploadImageBlob(await getLocalImageBlob(imageReference), supabase, false);
  }

  const response = await fetch(imageReference);
  if (!response.ok) {
    throw new Error('Không thể đọc ảnh để đồng bộ lên Cloud.');
  }
  return uploadImageBlob(await response.blob(), supabase, true);
};

interface ImageMigrationResult {
  value: unknown;
  changed: boolean;
}

const createUploadLimiter = (maxConcurrent: number) => {
  let activeUploads = 0;
  const waitingUploads: Array<() => void> = [];

  return <T,>(upload: () => Promise<T>): Promise<T> => new Promise((resolve, reject) => {
    const startUpload = () => {
      activeUploads += 1;
      void upload()
        .then(resolve, reject)
        .finally(() => {
          activeUploads -= 1;
          waitingUploads.shift()?.();
        });
    };

    if (activeUploads < maxConcurrent) startUpload();
    else waitingUploads.push(startUpload);
  });
};

const moveImagesToCloudStorage = async (
  value: unknown,
  supabase: SupabaseClient,
  uploadedImages: Map<string, Promise<string>>,
  uploadImage: (imageReference: string) => Promise<string>
): Promise<ImageMigrationResult> => {
  if (Array.isArray(value)) {
    const migratedItems = await Promise.all(
      value.map(item => moveImagesToCloudStorage(item, supabase, uploadedImages, uploadImage))
    );
    return {
      value: migratedItems.map(item => item.value),
      changed: migratedItems.some(item => item.changed)
    };
  }
  if (!value || typeof value !== 'object') {
    return { value, changed: false };
  }

  const entries = await Promise.all(Object.entries(value).map(async ([key, item]) => {
    if (key === 'imageUrl' && typeof item === 'string' &&
      (item.startsWith('data:image/') || isLocalImageReference(item))) {
      let upload = uploadedImages.get(item);
      if (!upload) {
        upload = uploadImage(item);
        uploadedImages.set(item, upload);
      }
      try {
        const url = await upload;
        return [key, url, true] as const;
      } catch (error) {
        uploadedImages.delete(item);
        throw error;
      }
    }

    const migratedItem = await moveImagesToCloudStorage(item, supabase, uploadedImages, uploadImage);
    return [key, migratedItem.value, migratedItem.changed] as const;
  }));

  return {
    value: Object.fromEntries(entries.map(([key, item]) => [key, item])),
    changed: entries.some(([, , changed]) => changed)
  };
};

const linkLocalImagesToCloudUrls = async (
  localValue: unknown,
  cloudValue: unknown
): Promise<void> => {
  if (Array.isArray(localValue) && Array.isArray(cloudValue)) {
    await Promise.all(localValue.map((item, index) =>
      linkLocalImagesToCloudUrls(item, cloudValue[index])
    ));
    return;
  }
  if (!localValue || typeof localValue !== 'object' ||
    !cloudValue || typeof cloudValue !== 'object') return;

  await Promise.all(Object.entries(localValue).map(async ([key, item]) => {
    const cloudItem = (cloudValue as Record<string, unknown>)[key];
    if (key === 'imageUrl' && typeof item === 'string' && isLocalImageReference(item) &&
      typeof cloudItem === 'string' && /^https?:\/\//i.test(cloudItem)) {
      await linkLocalImageToRemoteUrl(item, cloudItem);
      return;
    }
    await linkLocalImagesToCloudUrls(item, cloudItem);
  }));
};

export interface CloudConfig {
  url: string;
  key: string;
}

export const getCloudConfig = (): CloudConfig | null => {
  const cfg = localStorage.getItem('supabase_config');
  return cfg ? JSON.parse(cfg) : null;
};

export const saveCloudConfig = (config: CloudConfig) => {
  localStorage.setItem('supabase_config', JSON.stringify(config));
};

let supabaseInstance: SupabaseClient | null = null;

export const getSupabaseClient = () => {
  if (supabaseInstance) {
    return supabaseInstance;
  }
  const config = getCloudConfig();
  if (config?.url && config.key) {
    supabaseInstance = createClient(config.url, config.key);
    return supabaseInstance;
  }
  console.warn("Supabase client not initialized. Check your cloud config.");
  return null;
}

export const resetSupabaseClient = () => {
  supabaseInstance = null;
  getSupabaseClient(); // Immediately try to create a new one
}


export interface CloudData {
  revenue: any[];
  invoices: any[];
  consignment: any[];
  inventory?: any[];
  customersInfo?: any[];
  accounts?: any[];
  auditLogs?: any[];
}

export const pushToCloud = async (data: CloudData) => {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Chưa cấu hình Supabase");

  const localMigration = await localizeInlineImageData(data);
  const localData = localMigration.value as CloudData;
  const limitImageUploads = createUploadLimiter(4);
  const migration = await moveImagesToCloudStorage(
    localData,
    supabase,
    new Map(),
    imageReference => limitImageUploads(() => uploadImageReference(imageReference, supabase))
  );
  const cloudData = migration.value as typeof data;

  const { error: err1 } = await supabase.from('shop_data').upsert({
    id: 'current_store_data',
    content: cloudData,
    updated_at: new Date().toISOString()
  });

  if (err1) throw err1;

  await linkLocalImagesToCloudUrls(localData, cloudData);

  if (localMigration.changed) {
    const localStorageKeys: Array<[keyof typeof cloudData, string]> = [
      ['revenue', 'revenueData'],
      ['invoices', 'invoicesData'],
      ['consignment', 'consignmentData'],
      ['inventory', 'shopInventoryData'],
      ['customersInfo', 'customersInfoData'],
      ['accounts', 'accountsData'],
      ['auditLogs', 'auditLogsData']
    ];
    for (const [dataKey, storageKey] of localStorageKeys) {
      const value = localData[dataKey];
      if (value !== undefined) {
        localStorage.setItem(storageKey, JSON.stringify(value));
      }
    }
    window.dispatchEvent(new Event('storage'));
  }

  localStorage.setItem('lastCloudSyncAt', new Date().toISOString());
  return true;
};

export const pullFromCloud = async () => {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Chưa cấu hình Supabase");

  const { data, error } = await supabase
    .from('shop_data')
    .select('content')
    .eq('id', 'current_store_data')
    .single();

  if (error) throw error;
  const limitImageUploads = createUploadLimiter(4);
  const migration = await moveImagesToCloudStorage(
    data.content,
    supabase,
    new Map(),
    imageReference => limitImageUploads(() => uploadImageReference(imageReference, supabase))
  );
  const cloudData = migration.value as CloudData;

  if (migration.changed) {
    const { error: updateError } = await supabase.from('shop_data').upsert({
      id: 'current_store_data',
      content: cloudData,
      updated_at: new Date().toISOString()
    });
    if (updateError) throw updateError;
  }

  const localImages = await localizeCachedRemoteImageData(cloudData);
  return localImages.value as CloudData;
};

export const SQL_INSTRUCTIONS = `
-- Chạy lệnh này trong SQL Editor của Supabase:

-- (Nếu bạn đã cài đặt trước đó) Xóa bảng cũ để bắt đầu lại:
-- DROP TABLE IF EXISTS shop_data;

-- BƯỚC 1: Tạo bảng lưu trữ dữ liệu mới (không cần cột user_id)
CREATE TABLE IF NOT EXISTS shop_data (
  id TEXT PRIMARY KEY,
  content JSONB,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- BƯỚC 2: Bật Row Level Security (RLS)
ALTER TABLE shop_data ENABLE ROW LEVEL SECURITY;

-- BƯỚC 3: Tạo Policy cho phép ứng dụng đọc/ghi công khai
-- Lưu ý: Điều này cho phép bất kỳ ai có URL và anon key của bạn truy cập dữ liệu.
DROP POLICY IF EXISTS "Public Access" ON shop_data;
CREATE POLICY "Public Access"
ON shop_data
FOR ALL
USING (true)
WITH CHECK (true);

-- BƯỚC 4: Tạo bucket công khai để lưu ảnh riêng, tránh nhét ảnh Base64 vào database
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('shop-images', 'shop-images', true, 524288, ARRAY['image/webp'])
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Ứng dụng chỉ cần quyền tải ảnh mới lên; ảnh được đọc qua public URL.
DROP POLICY IF EXISTS "Allow app to upload shop images" ON storage.objects;
CREATE POLICY "Allow app to upload shop images"
ON storage.objects
FOR INSERT
TO anon
WITH CHECK (bucket_id = 'shop-images');
`;