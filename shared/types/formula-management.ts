export interface RecycleBinItem {
  id: string
  title: string
  latex: string
  deletedAt: string
  expiresAt: string
}
export interface RecycleBinPage {
  items: RecycleBinItem[]
  nextCursor: string | null
  serverNow: string
}
export interface ManagementResult {
  ids: string[]
  changedCount: number
}

export interface RecycleClearResult {
  changedCount: number
  removedIds: string[]
  blocked: { id: string; title: string; deletedAt: string; taskCount: number; reason: string }[]
}
