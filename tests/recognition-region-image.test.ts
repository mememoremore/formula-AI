import assert from 'node:assert/strict'
import { test } from 'vitest'
import sharp from 'sharp'
import { cropRecognitionRegion } from '../server/services/recognition-region-image'

async function sourcePixels() {
  const width = 48,
    height = 24
  const pixels = Buffer.alloc(width * height * 3)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 3
      pixels[offset] = x * 4
      pixels[offset + 1] = y * 8
      pixels[offset + 2] = (x + y) % 2 ? 0 : 255
    }
  return {
    width,
    height,
    pixels,
    image: await sharp(pixels, { raw: { width, height, channels: 3 } })
      .png()
      .toBuffer(),
  }
}

test('裁剪像素准确对应归一化原图，不缩放、不修补笔迹', async () => {
  const source = await sourcePixels()
  const region = { x: 11, y: 3, width: 17, height: 7 }
  const crop = await cropRecognitionRegion(source.image, region)
  assert.equal(crop.width, region.width)
  assert.equal(crop.height, region.height)
  const actual = await sharp(crop.data).raw().toBuffer()
  const expected = Buffer.concat(
    Array.from({ length: region.height }, (_, row) => {
      const start = ((region.y + row) * source.width + region.x) * 3
      return source.pixels.subarray(start, start + region.width * 3)
    }),
  )
  assert.deepEqual(actual, expected)
})

test('持久区域带有标识、状态和日期时，只校验矩形字段', async () => {
  const source = await sourcePixels()
  const persisted = {
    id: 'region-id',
    status: 'PREPARING',
    createdAt: new Date(),
    x: 0,
    y: 0,
    width: source.width,
    height: source.height,
  }
  const crop = await cropRecognitionRegion(source.image, persisted)
  assert.deepEqual(await sharp(crop.data).raw().toBuffer(), source.pixels)
})

test('拒绝空图、越界、非整数和非有限区域，不能由模型调用兜底', async () => {
  const source = await sourcePixels()
  const valid = { x: 0, y: 0, width: 10, height: 10 }
  await assert.rejects(cropRecognitionRegion(Buffer.alloc(0), valid))
  for (const invalid of [
    { ...valid, x: -1 },
    { ...valid, width: 0 },
    { ...valid, y: NaN },
    { ...valid, width: 0.5 },
    { ...valid, x: 45 },
    { ...valid, y: 20 },
  ])
    await assert.rejects(cropRecognitionRegion(source.image, invalid))
})
