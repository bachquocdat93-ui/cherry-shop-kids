export const compressImageBlob = (
  file: Blob,
  maxDimension = 160,
  quality = 0.42
): Promise<Blob> => {
  if (!file.type.startsWith('image/')) {
    return Promise.reject(new Error('File đã chọn không phải là hình ảnh.'));
  }

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc file ảnh.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Định dạng ảnh không được hỗ trợ.'));
      img.onload = () => {
        let width = img.width;
        let height = img.height;

        if (width > height && width > maxDimension) {
          height = Math.round(height * (maxDimension / width));
          width = maxDimension;
        } else if (height > maxDimension) {
          width = Math.round(width * (maxDimension / height));
          height = maxDimension;
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d');
        if (!context) {
          reject(new Error('Trình duyệt không hỗ trợ xử lý ảnh.'));
          return;
        }

        context.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          compressed => compressed
            ? resolve(compressed)
            : reject(new Error('Không thể nén file ảnh.')),
          'image/webp',
          quality
        );
      };
      img.src = reader.result as string;
    };
    reader.readAsDataURL(file);
  });
};

export const compressImageFile = async (
  file: File,
  maxDimension = 160,
  quality = 0.42
): Promise<string> => {
  if (file.size > 5 * 1024 * 1024) {
    throw new Error('Ảnh quá lớn. Vui lòng chọn ảnh nhỏ hơn 5MB.');
  }

  const compressed = await compressImageBlob(file, maxDimension, quality);
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Không thể đọc file ảnh đã nén.'));
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('Không thể mã hóa file ảnh đã nén.'));
        return;
      }
      resolve(reader.result);
    };
    reader.readAsDataURL(compressed);
  });
};
