import type { FormulaLibraryPage } from '../../shared/types/library'
import type { RecognitionHistoryPage } from '../../shared/types/tasks'

export interface HomeRecent {
  ownerId: string | null
  formulas: FormulaLibraryPage['items']
  recognitions: RecognitionHistoryPage['items']
  failed: ('formulas' | 'recognitions')[]
}
export const emptyHomeRecent = (): HomeRecent => ({
  ownerId: null,
  formulas: [],
  recognitions: [],
  failed: [],
})
type HomeRequest = <T>(
  path: string,
  options: { signal: AbortSignal; retry: 0; timeout: number },
) => Promise<T>

/** 部分失败不能遮住另一组成功记录。 */
export async function loadHomeRecent(
  ownerId: string,
  request: HomeRequest,
  signal: AbortSignal,
): Promise<HomeRecent> {
  const options = { signal, retry: 0 as const, timeout: 10_000 }
  const [formulas, recognitions] = await Promise.allSettled([
    request<FormulaLibraryPage>('/api/account/library', options),
    request<RecognitionHistoryPage>('/api/account/recognitions', options),
  ])

  signal.throwIfAborted()
  return {
    ownerId,
    formulas: formulas.status === 'fulfilled' ? formulas.value.items.slice(0, 1) : [],
    recognitions:
      recognitions.status === 'fulfilled'
        ? recognitions.value.items.filter((item) => item.resultState !== 'deleted').slice(0, 10)
        : [],
    failed: [
      ...(formulas.status === 'rejected' ? ['formulas' as const] : []),
      ...(recognitions.status === 'rejected' ? ['recognitions' as const] : []),
    ],
  }
}
