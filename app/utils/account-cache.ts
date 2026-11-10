/** Nuxt owns home/history/conversation snapshots; Query owns formula collections/details. */
export const accountReadKeys = {
  home: 'home-recent',
  conversations: (owner: string) => 'account-conversations-' + owner,
  history: (owner: string, q = '') =>
    'account-history-' + owner + (q ? ':' + encodeURIComponent(q) : ''),
}

/** 业务失效范围；调用方显式执行清理，并继续负责当前窗口的数据更新。 */
export function usageInvalidated(key: string) {
  return key === 'account-usage' || key.startsWith('account-usage-')
}

/** 详情由保存结果就地更新，不在这里清空它或固定版本的对话上下文。 */
export function formulaViewsInvalidated(key: string) {
  // Retain invalidation of pre-migration aliases without creating a duplicate cache.
  return (
    key.startsWith('account-library-') ||
    key === 'account-categories' ||
    key === 'account-history' ||
    key.startsWith('account-history-') ||
    key === accountReadKeys.home
  )
}

export function chatSubmissionInvalidated(key: string) {
  return (
    key === 'account-conversations' ||
    key.startsWith('account-conversations-') ||
    usageInvalidated(key) ||
    key === accountReadKeys.home
  )
}
