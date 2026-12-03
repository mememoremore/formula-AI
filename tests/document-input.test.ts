import { test, expect } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  documentExportInputSchema,
  documentPreviewInputSchema,
  documentSnapshotSchema,
  formulaImageInputSchema,
} from '../shared/schemas/document-export'

const sections = {
  notes: true,
  conditions: true,
  mastery: true,
  questions: true,
  explanation: false,
  image: false,
}
const item = () => ({
  id: randomUUID(),
  updatedAt: '2026-01-01T00:00:00.000Z',
  versionId: randomUUID(),
  learningRevision: 0,
})
const body = () => ({
  requestKey: randomUUID(),
  title: ' 我的文档 ',
  mode: 'study',
  format: 'editable',
  items: [item()],
  sections,
})

test('document submission is strict, bounded, ordered and normalizes IDs before duplicate validation', () => {
  const valid = body()
  expect(documentExportInputSchema.parse(valid).title).toBe('我的文档')
  for (const bad of [
    { ...valid, ownerId: randomUUID() },
    { ...valid, items: [] },
    { ...valid, mode: 'online' },
    { ...valid, format: 'html' },
    { ...valid, title: 'x'.repeat(101) },
    { ...valid, inputDocxId: 'bad' },
    { ...valid, sections: { ...sections, rawHtml: true } },
    {
      ...valid,
      items: [valid.items[0], { ...valid.items[0]!, id: valid.items[0]!.id.toUpperCase() }],
    },
    { ...valid, items: Array.from({ length: 21 }, item) },
    { ...valid, items: [{ ...item(), learningRevision: -1 }] },
  ])
    expect(documentExportInputSchema.safeParse(bad).success).toBe(false)
  const ordered = [item(), item()]
  expect(
    documentExportInputSchema.parse({ ...valid, items: ordered }).items.map((i) => i.id),
  ).toEqual(ordered.map((i) => i.id))
})

test('document preview and image copy reject unsupported fields, malformed input and overflow', () => {
  const first = item()
  expect(
    documentPreviewInputSchema.safeParse({ items: [{ id: first.id, updatedAt: first.updatedAt }] })
      .success,
  ).toBe(true)
  expect(documentPreviewInputSchema.safeParse({ items: [first] }).success).toBe(false)
  expect(
    documentPreviewInputSchema.safeParse({ items: [{ id: first.id, updatedAt: 'yesterday' }] })
      .success,
  ).toBe(false)
  for (const bad of [
    { formulas: [] },
    { formulas: [' '] },
    { formulas: ['x'.repeat(5001)] },
    { formulas: Array(21).fill('x') },
    { formulas: ['x'], url: 'https://invalid.example' },
  ])
    expect(formulaImageInputSchema.safeParse(bad).success).toBe(false)
  expect(formulaImageInputSchema.parse({ formulas: [' x^2 ', 'y'] }).formulas).toEqual(['x^2', 'y'])
})

test('immutable document snapshots validate all selected content and omit arbitrary executable fields', () => {
  const first = item()
  const row = {
    id: first.id,
    versionId: first.versionId,
    title: '公式',
    latex: 'x',
    isMock: false,
    imageId: null,
    notes: '',
    conditions: '',
    mastery: 'unfamiliar',
    masteryNotes: '',
    questions: [],
    explanation: null,
  }
  const snapshot = { title: '文档', mode: 'study', format: 'editable', sections, items: [row] }
  expect(documentSnapshotSchema.safeParse(snapshot).success).toBe(true)
  expect(
    documentSnapshotSchema.safeParse({ ...snapshot, items: [{ ...row, notes: 'x'.repeat(6001) }] })
      .success,
  ).toBe(false)
  expect(
    documentSnapshotSchema.safeParse({
      ...snapshot,
      items: [{ ...row, questions: [{ question: '', answer: 'x' }] }],
    }).success,
  ).toBe(false)
  expect(
    documentSnapshotSchema.safeParse({ ...snapshot, items: [{ ...row, filePath: '/etc/passwd' }] })
      .success,
  ).toBe(false)
})
