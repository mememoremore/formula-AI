import { test } from 'vitest'
import assert from 'node:assert/strict'
import { loadHomeRecent } from '../app/utils/home-overview'
import type { FormulaLibraryPage } from '../shared/types/library'
import type { RecognitionHistoryPage } from '../shared/types/tasks'

const library: FormulaLibraryPage = {
  items: [
    {
      id: 'f',
      title: '公式',
      latex: 'x=1',
      createdAt: '2026-10-26',
      versionNumber: 1,
      isMock: false,
      category: null,
      favorite: false,
    },
  ],
  nextCursor: null,
}
const recognitions: RecognitionHistoryPage = {
  items: Array.from({ length: 11 }, (_, index) => ({
    id: String(index),
    title: '识别记录',
    createdAt: '2026-10-26',
    status: 'COMPLETED',
    resultState: index === 0 ? 'deleted' : 'available',
    formulaId: 'f',
    latex: 'x=1',
    errorMessage: null,
  })),
  nextCursor: null,
}
for (const failure of ['', 'library', 'recognitions', 'both']) {
  test('首页部分失败隔离：' + (failure || '成功'), async () => {
    const controller = new AbortController()
    const calls: string[] = []
    const result = await loadHomeRecent(
      'owner',
      async <T>(path: string, options: { signal: AbortSignal; retry: 0; timeout: number }) => {
        calls.push(path)
        assert.equal(options.signal, controller.signal)
        assert.equal(options.retry, 0)
        assert.equal(options.timeout, 10_000)
        if (failure === 'both' || (failure && path.endsWith(failure))) throw new Error('受控故障')
        // 此替身只实现两个已声明 DTO；断言不进入生产代码。
        return (path.endsWith('library') ? library : recognitions) as T
      },
      controller.signal,
    )
    assert.equal(result.ownerId, 'owner')
    assert.equal(calls.length, 2)
    assert.equal(result.formulas.length, failure === 'library' || failure === 'both' ? 0 : 1)
    assert.equal(
      result.recognitions.length,
      failure === 'recognitions' || failure === 'both' ? 0 : 10,
    )
    assert.ok(result.recognitions.every((item) => item.resultState !== 'deleted'))
    assert.equal(result.failed.length, failure === 'both' ? 2 : failure ? 1 : 0)
  })
}
test('取消后的旧结果不能作为首页成功结果提交', async () => {
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    loadHomeRecent(
      'old-owner',
      async <T>(path: string) => (path.endsWith('library') ? library : recognitions) as T,
      controller.signal,
    ),
    { name: 'AbortError' },
  )
})
