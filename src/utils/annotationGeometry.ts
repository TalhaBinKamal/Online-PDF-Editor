import type { CropRect, NormalizedPoint, PdfAnnotation } from '../types/pdf';

export function lineBounds(startPoint: NormalizedPoint, endPoint: NormalizedPoint) {
  return {
    startPoint, endPoint,
    x: Math.min(startPoint.x, endPoint.x),
    y: Math.min(startPoint.y, endPoint.y),
    width: Math.abs(endPoint.x - startPoint.x),
    height: Math.abs(endPoint.y - startPoint.y),
  };
}

// Coordinates are page-relative. Always transform the original gesture snapshot
// so a long drag never accumulates rounding errors.
export function transformAnnotation(ann: PdfAnnotation, box: CropRect): Partial<PdfAnnotation> {
  const transform = (point: NormalizedPoint) => ({
    x: box.x + (point.x - ann.x) * box.width / (ann.width || 1),
    y: box.y + (point.y - ann.y) * box.height / (ann.height || 1),
  });
  if (ann.kind === 'draw') return { ...box, points: ann.points?.map(transform) };
  if (ann.kind === 'shape' && ann.startPoint && ann.endPoint) {
    return { ...box, startPoint: transform(ann.startPoint), endPoint: transform(ann.endPoint) };
  }
  return box;
}
