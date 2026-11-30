'use client';

import React, { useEffect, useState } from 'react';
import { isIdbRef, resolveAssetUrl } from '@/lib/indexedDbAssets';

interface ResolvedImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackSrc?: string;
}

const DEFAULT_FALLBACK = '/projects/thumbnails/palm-tower-a.svg';

export function ResolvedImage({
  src,
  alt,
  className = '',
  fallbackSrc = DEFAULT_FALLBACK,
}: ResolvedImageProps) {
  const [resolvedUrl, setResolvedUrl] = useState<string>(
    src && !isIdbRef(src) ? src : fallbackSrc
  );

  useEffect(() => {
    let active = true;
    let objectUrlToRevoke: string | null = null;

    async function load() {
      if (!src) {
        setResolvedUrl(fallbackSrc);
        return;
      }
      if (!isIdbRef(src)) {
        setResolvedUrl(src);
        return;
      }
      const res = await resolveAssetUrl(src);
      if (!active) {
        if (res.isBlob && res.url) URL.revokeObjectURL(res.url);
        return;
      }
      if (res.url) {
        if (res.isBlob) objectUrlToRevoke = res.url;
        setResolvedUrl(res.url);
      } else {
        setResolvedUrl(fallbackSrc);
      }
    }

    load();
    return () => {
      active = false;
      if (objectUrlToRevoke) URL.revokeObjectURL(objectUrlToRevoke);
    };
  }, [src, fallbackSrc]);

  return (
    <img
      src={resolvedUrl}
      alt={alt}
      className={className}
      onError={() => {
        if (resolvedUrl !== fallbackSrc) setResolvedUrl(fallbackSrc);
      }}
    />
  );
}
