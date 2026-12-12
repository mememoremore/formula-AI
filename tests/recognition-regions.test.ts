import { expect, test } from 'vitest'
import {
  clampRegion,
  regionFits,
  regionFromPoints,
  rotatedSize,
  sourcePoint,
} from '../shared/recognition-regions'
import { acceptBatchSnapshot, readBatchReceipt } from '../app/utils/recognition-batch-state'
import type { RecognitionBatchState } from '../shared/types/recognition-batch'

const id = '11111111-1111-4111-8111-111111111111'

test('rotated view points map to the original normalized pixels in all quarter turns', () => {
  const original = { x: 20, y: 30 }
  const views = [original, { x: 70, y: 20 }, { x: 180, y: 70 }, { x: 30, y: 180 }]
  for (let rotation = 0; rotation < 4; rotation++)
    expect(sourcePoint(views[rotation]!, 200, 100, rotation)).toEqual(original)
  expect(rotatedSize(200, 100, 1)).toEqual({ width: 100, height: 200 })
})

test('reverse dragging, border positions and numeric resizing stay inside source image', () => {
  expect(regionFromPoints({ x: 90, y: 80 }, { x: 20, y: 10 }, 100, 100)).toEqual({
    x: 20,
    y: 10,
    width: 70,
    height: 70,
  })
  expect(clampRegion({ x: 99.8, y: -2, width: 50, height: 100 }, 100, 60)).toEqual({
    x: 99,
    y: 0,
    width: 1,
    height: 60,
  })
  expect(regionFits({ x: 0, y: 0, width: 100, height: 60 }, 100, 60)).toBe(true)
  expect(regionFits({ x: 1, y: 0, width: 100, height: 60 }, 100, 60)).toBe(false)
  expect(regionFits({ x: 0.5, y: 0, width: 1, height: 1 }, 100, 60)).toBe(false)
})

test('only a bounded valid submission can be restored from storage', () => {
  const body = {
    requestKey: id,
    fileId: id,
    regions: [{ x: 0, y: 0, width: 10, height: 10 }],
  }
  expect(readBatchReceipt(JSON.stringify(body))).toEqual(body)
  for (const mode of ['handwritten', 'printed']) {
    expect(readBatchReceipt(JSON.stringify({ ...body, mode }))).toEqual(body)
    expect(() => readBatchReceipt(JSON.stringify({ ...body, mode, ownerId: id }))).toThrow()
  }
  expect(() => readBatchReceipt(JSON.stringify({ ...body, mode: 'unknown' }))).toThrow()
  expect(readBatchReceipt(null)).toBeNull()
  expect(() => readBatchReceipt(JSON.stringify({ ...body, regions: [] }))).toThrow()
  expect(() =>
    readBatchReceipt(JSON.stringify({ ...body, regions: Array(21).fill(body.regions[0]) })),
  ).toThrow()
  expect(() => readBatchReceipt(JSON.stringify({ ...body, ownerId: id }))).toThrow()
})

test('late snapshots cannot restore an older batch revision', () => {
  const previous = { id, revision: 9, status: 'FINISHED' } as RecognitionBatchState
  expect(acceptBatchSnapshot(previous, { ...previous, revision: 8, status: 'RUNNING' })).toBe(
    previous,
  )
  const refreshed = { ...previous, regions: [] }
  expect(acceptBatchSnapshot(previous, refreshed)).toBe(refreshed)
  expect(() => acceptBatchSnapshot(previous, { ...previous, id: 'other' })).toThrow()
})
