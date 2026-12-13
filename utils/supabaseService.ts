import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { compressImageBlob } from './imageCompression';

const IMAGE_BUCKET = 'shop-images';
const IMAGE_FOLDER = 'shop-data';

const uploadImageDataUrl = async (imageUrl: string, supabase: SupabaseClient): Promise<string> => {
  const response = await fetch(imageUrl);
  if (!response.ok) {
    throw new Error('Không thể đọc ảnh để đồng bộ lên Cloud.');
  }

  const compressedImage = await compressImageBlob(await response.blob());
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

  const alreadyUploaded = error && (
    String(error.statusCode) === '409' || error.error === 'Duplicate'
  );
  if (error && !alreadyUploaded) {
    throw error;
  }

  return supabase.storage.from(IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
};

interface ImageMigrationResult {
  value: unknown;
  changed: boolean;
}

const moveImagesToCloudStorage = async (
  value: unknown,
  supabase: SupabaseClient,
  uploadedImages: Map<string, Promise<string>>
): Promise<ImageMigrationResult> => {
  if (Array.isArray(value)) {
    const migratedItems = await Promise.all(
      value.map(item => moveImagesToCloudStorage(item, supabase, uploadedImages))
    );
    return {
      value: migratedItems.map(item => item.value),
      changed: migratedItems.some(item => item.changed)
    };
  }
  if (!value || typeof value !== 'object') {
    return { value, changed: false };
  }

  const result: Record<string, unknown> = {};
  let changed = false;
  for (const [key, item] of Object.entries(value)) {
    if (key === 'imageUrl' && typeof item === 'string' && item.startsWith('data:image/')) {
      let upload = uploadedImages.get(item);
      if (!upload) {
        upload = uploadImageDataUrl(item, supabase);
        uploadedImages.set(item, upload);
      }
      try {
        result[key] = await upload;
      } catch (error) {
        uploadedImages.delete(item);
        throw error;
      }
      changed = true;
    } else {
      const migratedItem = await moveImagesToCloudStorage(item, supabase, uploadedImages);
      result[key] = migratedItem.value;
      changed ||= migratedItem.changed;
    }
  }
  return { value: result, changed };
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


export const pushToCloud = async (data: {
  revenue: any[];
  invoices: any[];
  consignment: any[];
  inventory?: any[];
  customersInfo?: any[];
  accounts?: any[];
  auditLogs?: any[];
}) => {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error("Chưa cấu hình Supabase");

  const migration = await moveImagesToCloudStorage(data, supabase, new Map());
  const cloudData = migration.value as typeof data;

  const { error: err1 } = await supabase.from('shop_data').upsert({
    id: 'current_store_data',
    content: cloudData,
    updated_at: new Date().toISOString()
  });

  if (err1) throw err1;

  if (migration.changed) {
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
      const value = cloudData[dataKey];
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
  return data.content;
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