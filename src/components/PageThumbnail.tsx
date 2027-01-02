import React, { useEffect, useRef, useState } from 'react';
import type { ManagedPage } from '../types/pdf';
import { pageThumbnail, type LoadedPdfSource } from '../utils/pdfEngine';

interface PageThumbnailProps {
  page: ManagedPage;
  sources: Record<string, LoadedPdfSource>;
  pageNumber: number;
}

/** Draws a thumbnail the first time it scrolls near the visible area. */
export const PageThumbnail: React.FC<PageThumbnailProps> = React.memo(({ page, sources, pageNumber }) => {
  const placeholderRef = useRef<HTMLDivElement | null>(null);
  const [image, setImage] = useState<{ page: ManagedPage; url: string } | null>(null);
  const ready = image?.page === page;

  useEffect(() => {
    const el = placeholderRef.current;
    if (!el || ready) return;
    let cancelled = false;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      pageThumbnail(page, sources)
        .then(url => { if (!cancelled) setImage({ page, url }); })
        .catch(() => { /* Keep the page number if this page cannot be drawn. */ });
    }, { rootMargin: '400px 0px' });
    observer.observe(el);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [page, sources, ready]);

  if (ready) return <img src={image.url} alt={`Page ${pageNumber} thumbnail`} />;
  return <div ref={placeholderRef} className="thumb-placeholder">Page {pageNumber}</div>;
});
