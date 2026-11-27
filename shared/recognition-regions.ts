import type { RecognitionRegion } from './schemas/recognition-batch'

export interface ImagePoint {
  x: number
  y: number
}
export function rotationStep(value: number) {
  return ((value % 4) + 4) % 4
}

export function rotatedSize(width: number, height: number, rotation: number) {
  return rotationStep(rotation) % 2 ? { width: height, height: width } : { width, height }
}

/** Convert a point in the rotated view back to normalized source pixels. */
export function sourcePoint(
  point: ImagePoint,
  width: number,
  height: number,
  rotation: number,
): ImagePoint {
  switch (rotationStep(rotation)) {
    case 1:
      return { x: point.y, y: height - point.x }
    case 2:
      return { x: width - point.x, y: height - point.y }
    case 3:
      return { x: width - point.y, y: point.x }
    default:
      return point
  }
}

export function clampRegion(
  region: RecognitionRegion,
  width: number,
  height: number,
): RecognitionRegion {
  const x = Math.max(0, Math.min(width - 1, Math.round(region.x)))
  const y = Math.max(0, Math.min(height - 1, Math.round(region.y)))
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(region.width))),
    height: Math.max(1, Math.min(height - y, Math.round(region.height))),
  }
}

export function regionFromPoints(
  start: ImagePoint,
  end: ImagePoint,
  width: number,
  height: number,
) {
  return clampRegion(
    {
      x: Math.min(start.x, end.x),
      y: Math.min(start.y, end.y),
      width: Math.abs(end.x - start.x),
      height: Math.abs(end.y - start.y),
    },
    width,
    height,
  )
}

export function regionFits(region: RecognitionRegion, width: number, height: number) {
  return (
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width > 0 &&
    height > 0 &&
    [region.x, region.y, region.width, region.height].every(Number.isSafeInteger) &&
    region.x >= 0 &&
    region.y >= 0 &&
    region.width > 0 &&
    region.height > 0 &&
    region.x + region.width <= width &&
    region.y + region.height <= height
  )
}
