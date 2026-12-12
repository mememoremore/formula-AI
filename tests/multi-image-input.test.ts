import { expect, test } from 'vitest'
import { multiImageBatchInputSchema } from '../shared/schemas/recognition-batch'
const id = (n: number) => '11111111-1111-4111-8111-' + String(n).padStart(12, '0')
const base = { requestKey: id(0), processing: 'single' }
const images = Array.from({ length: 10 }, (_, i) => ({ fileId: id(i + 1) }))
const region = { x: 0, y: 0, width: 10, height: 10 }

test('multi input accepts one or ten images without model mode', () => {
  expect(multiImageBatchInputSchema.parse({ ...base, images: [images[0]] })).toEqual({
    ...base,
    images: [images[0]],
  })
  expect(multiImageBatchInputSchema.parse({ ...base, images }).images).toHaveLength(10)
  expect(
    multiImageBatchInputSchema.parse({
      ...base,
      processing: 'multiple',
      images: images.map((image) => ({
        ...image,
        regions: Array.from({ length: 20 }, (_, x) => ({ ...region, x })),
      })),
    }).images,
  ).toHaveLength(10)
})

test('multi input rejects empty/eleven images, duplicate IDs, mixed shapes and unsafe coordinates', () => {
  for (const body of [
    { ...base, images: [] },
    { ...base, images: [...images, { fileId: id(11) }] },
    { ...base, images: [images[0], images[0]] },
    { ...base, images: [{ ...images[0], regions: [region] }] },
    { ...base, processing: 'multiple', images: [images[0]] },
    { ...base, processing: 'multiple', images: [{ ...images[0], regions: [] }] },
    { ...base, processing: 'multiple', images: [{ ...images[0], regions: [region, region] }] },
    {
      ...base,
      processing: 'multiple',
      images: [{ ...images[0], regions: Array.from({ length: 21 }, (_, x) => ({ ...region, x })) }],
    },
    {
      ...base,
      processing: 'multiple',
      images: [{ ...images[0], regions: [{ ...region, x: NaN }] }],
    },
    { ...base, images, ownerId: id(9) },
    { ...base, images, mode: 'printed' },
  ])
    expect(multiImageBatchInputSchema.safeParse(body).success).toBe(false)
})
