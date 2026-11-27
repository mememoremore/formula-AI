import { test, expect, afterEach, vi } from 'vitest'
import {
  formulaClipboardContent,
  copyFormulaText,
  copyFormulaPng,
} from '../../app/utils/formula-clipboard'

afterEach(() => vi.unstubAllGlobals())

test('clipboard keeps ordered formulas, removes TeX annotations and emits readable fractions/scripts', () => {
  const value = formulaClipboardContent(['\\frac{x^2}{y}', 'a+b'])
  expect(value.latex).toBe('\\frac{x^2}{y}\na+b')
  expect(value.text).toContain('(x^(2))/(y)')
  expect(value.text.endsWith('a+b')).toBe(true)
  const xml = new DOMParser().parseFromString(value.mathml, 'text/xml')
  expect(xml.querySelectorAll('math')).toHaveLength(1)
  expect(xml.querySelectorAll('mtr')).toHaveLength(2)
  expect(value.mathml).not.toContain('annotation')
  expect(value.mathml).not.toContain('<script')
})

test('empty, over-limit and invalid TeX are rejected instead of copying partial formulas', () => {
  expect(() => formulaClipboardContent([])).toThrow()
  expect(() => formulaClipboardContent(Array.from({ length: 21 }, () => 'x'))).toThrow()
  expect(() => formulaClipboardContent(Array.from({ length: 5 }, () => 'x'.repeat(5000)))).toThrow()
  expect(() => formulaClipboardContent(['\\unknownCommand{x}'])).toThrow()
})

test('unsupported clipboard fails explicitly and never dispatches PNG loading', async () => {
  vi.stubGlobal('navigator', { clipboard: undefined })
  const load = vi.fn<() => Promise<Blob>>()
  await expect(copyFormulaText('x')).rejects.toThrow('手动复制')
  await expect(copyFormulaPng(load)).rejects.toThrow('下载PNG')
  expect(load).not.toHaveBeenCalled()
})

test('PNG write starts within the user call before asynchronous image resolution', async () => {
  const order: string[] = []
  class Item {
    constructor(public value: Record<string, Promise<Blob>>) {
      order.push('item')
    }
  }
  vi.stubGlobal('ClipboardItem', Item)
  vi.stubGlobal('navigator', {
    clipboard: {
      write: vi.fn(async () => {
        order.push('write')
      }),
    },
  })
  const load = vi.fn(() => {
    order.push('load')
    return Promise.resolve(new Blob(['png'], { type: 'image/png' }))
  })
  const pending = copyFormulaPng(load)
  expect(order).toEqual(['load', 'item', 'write'])
  await pending
})
