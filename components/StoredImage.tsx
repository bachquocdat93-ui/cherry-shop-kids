import React, { useEffect, useState } from 'react';
import type { ImgHTMLAttributes } from 'react';
import {
  cacheRemoteImage,
  getCachedRemoteImageReference,
  getLocalImageBlob,
  isLocalImageReference
} from '../utils/imageStore';

interface StoredImageProps extends ImgHTMLAttributes<HTMLImageElement> {
  src?: string;
}

const StoredImage: React.FC<StoredImageProps> = ({ src, ...props }) => {
  const [resolvedSrc, setResolvedSrc] = useState<string | undefined>(() =>
    src && !isLocalImageReference(src) ? src : undefined
  );

  useEffect(() => {
    if (!src || !isLocalImageReference(src)) {
      if (src && /^https?:\/\//i.test(src)) {
        let active = true;
        let objectUrl: string | undefined;
        setResolvedSrc(undefined);

        getCachedRemoteImageReference(src)
          .then(async reference => {
            if (!active) return;
            if (reference) {
              const blob = await getLocalImageBlob(reference);
              if (!active) return;
              objectUrl = URL.createObjectURL(blob);
              setResolvedSrc(objectUrl);
              return;
            }

            setResolvedSrc(src);
            void cacheRemoteImage(src).catch(error => {
              console.warn('Không thể lưu ảnh Cloud để xem ngoại tuyến:', error);
            });
          })
          .catch(error => {
            console.warn('Không thể đọc bộ nhớ ảnh ngoại tuyến:', error);
            if (active) setResolvedSrc(src);
          });

        return () => {
          active = false;
          if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
      }

      setResolvedSrc(src);
      return;
    }

    let active = true;
    let objectUrl: string | undefined;
    setResolvedSrc(undefined);

    getLocalImageBlob(src)
      .then(blob => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolvedSrc(objectUrl);
      })
      .catch(error => {
        console.error('Không thể hiển thị ảnh đã lưu cục bộ:', error);
      });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  return <img {...props} src={resolvedSrc} />;
};

export default StoredImage;
