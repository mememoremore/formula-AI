import { test, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import MathTextEditor from '../../app/components/MathTextEditor.vue'
import { mathEditorText } from '../../app/utils/math-editor'

const stubs = {
  AppModal: { template: '<div />' },
  ClientOnly: { template: '<div><slot /></div>' },
  MathFieldInput: true,
}

test('imported Unicode notation becomes editable math while prose and code remain text', () => {
  const value = 'Xi独立同分布；有限均值μ与方差0<σ²<∞；CLT描述√n尺度；`σ²`'
  const wrapper = mount(MathTextEditor, {
    props: { modelValue: value, legacyMath: true },
    global: { stubs },
  })
  const field = wrapper.get('[contenteditable]')
  expect(field.findAll('[data-latex]').map((part) => part.attributes('data-latex'))).toEqual([
    'X_i',
    '\\mu',
    '0<\\sigma ^{2}<\\infty',
    '\\sqrt{n}',
  ])
  expect(field.text()).toContain('CLT描述')
  expect(field.text()).toContain('`σ²`')
  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  expect(mathEditorText(field.element)).toContain('$\\sqrt{n}$')
  wrapper.unmount()
})

test('mixed Chinese notes render fractions and serialize their source exactly once', async () => {
  const value = '条件 $\\cos\\theta\\ne 0$，笔记 $\\frac{a}{b}$'
  const wrapper = mount(MathTextEditor, { props: { modelValue: value }, global: { stubs } })
  const field = wrapper.get('[contenteditable]')
  expect(field.findAll('[data-math-source]')).toHaveLength(2)
  expect(field.findAll('.katex-html')).toHaveLength(2)
  expect(mathEditorText(field.element)).toBe(value)
  field.element.append(document.createTextNode('，继续学习'))
  await field.trigger('input')
  expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual([value + '，继续学习'])
  wrapper.unmount()
})

test('composition and readonly fields do not commit partial input', async () => {
  const wrapper = mount(MathTextEditor, { props: { modelValue: '' }, global: { stubs } })
  const field = wrapper.get('[contenteditable]')
  await field.trigger('compositionstart')
  field.element.textContent = '中文 $x^2$'
  await field.trigger('input')
  expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  await field.trigger('compositionend')
  expect(field.findAll('[data-math-source]')).toHaveLength(1)
  expect(wrapper.emitted('update:modelValue')?.at(-1)).toEqual(['中文 $x^2$'])
  await wrapper.setProps({ disabled: true })
  await field.trigger('input')
  expect(wrapper.emitted('update:modelValue')).toHaveLength(1)
  wrapper.unmount()
})
