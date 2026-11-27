import { expect, test } from 'vitest'
import { mount } from '@vue/test-utils'
import FormulaRegionEditor from '../../app/components/FormulaRegionEditor.vue'

const regions = [
  { x: 5, y: 10, width: 40, height: 30 },
  { x: 60, y: 30, width: 20, height: 20 },
]

test('regions can be reordered and removed without changing the original coordinates', async () => {
  const wrapper = mount(FormulaRegionEditor, {
    props: { src: '/input', width: 100, height: 100, modelValue: regions },
  })
  await wrapper.get('image').trigger('load')
  await wrapper.get('[aria-label="上移区域2"]').trigger('click')
  expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual([regions[1], regions[0]])
  await wrapper.get('[aria-label="删除区域1"]').trigger('click')
  expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual([regions[1]])
})

test('selected region supports keyboard moves and constrained numeric resizing', async () => {
  const wrapper = mount(FormulaRegionEditor, {
    props: { src: '/input', width: 100, height: 100, modelValue: regions },
  })
  await wrapper.get('image').trigger('load')
  await wrapper.get('.region-list button').trigger('click')
  await wrapper.get('svg').trigger('keydown', { key: 'ArrowRight', shiftKey: true })
  expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual([
    { ...regions[0], x: 15 },
    regions[1],
  ])
  await wrapper.get('[aria-label="区域1width"]').setValue('999')
  expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual([
    { ...regions[0], width: 95 },
    regions[1],
  ])
})

test('disabled editor and a full twenty-region selection cannot add more work', async () => {
  const wrapper = mount(FormulaRegionEditor, {
    props: {
      src: '/input',
      width: 100,
      height: 100,
      modelValue: Array(20).fill(regions[0]),
      disabled: true,
    },
  })
  expect(wrapper.get('.editor-toolbar button').attributes('disabled')).toBeDefined()
  expect(
    wrapper.findAll('input').every((input) => input.attributes('disabled') !== undefined),
  ).toBe(true)
})

test('image loading failures prevent blank-image editing and expose an explicit retry', async () => {
  const wrapper = mount(FormulaRegionEditor, {
    props: { src: '/input', width: 100, height: 100, modelValue: [] },
  })
  expect(wrapper.get('.editor-toolbar button').attributes('disabled')).toBeDefined()
  await wrapper.get('image').trigger('error')
  expect(wrapper.get('[role="alert"]').text()).toContain('图片加载失败')
  await wrapper.get('[role="alert"] button').trigger('click')
  await wrapper.get('image').trigger('load')
  expect(wrapper.get('.editor-toolbar button').attributes('disabled')).toBeUndefined()
})

test('keyboard direction follows the rotated view while stored pixels remain in the original image', async () => {
  const wrapper = mount(FormulaRegionEditor, {
    props: { src: '/input', width: 100, height: 100, modelValue: regions },
  })
  await wrapper.get('image').trigger('load')
  await wrapper.get('.region-list button').trigger('click')
  await wrapper.findAll('.editor-toolbar button')[1]!.trigger('click')
  await wrapper.get('svg').trigger('keydown', { key: 'ArrowRight' })
  expect(wrapper.emitted('update:modelValue')?.at(-1)?.[0]).toEqual([
    { ...regions[0], y: 9 },
    regions[1],
  ])
})
