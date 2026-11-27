import type { RecognitionRegion } from '../schemas/recognition-batch'
export type BatchStatus = 'WAITING' | 'RUNNING' | 'PAUSED' | 'FINISHED' | 'STOPPING' | 'STOPPED'
export type RegionStatus = 'WAITING' | 'PREPARING' | 'ACTIVE' | 'COMPLETED' | 'FAILED' | 'SKIPPED'
export interface RecognitionBatchRegion extends RecognitionRegion {
  id: string
  position: number
  imageId?: string
  imagePosition?: number
  status: RegionStatus
  currentAttempt: number
  replaced?: boolean
  cropFileId: string | null
  taskId: string | null
  formulaId: string | null
  latex: string | null
  errorMessage: string | null
}
export interface RecognitionBatchState {
  id: string
  revision: number
  status: BatchStatus
  fileId: string
  processing?: 'single' | 'multiple'
  images?: RecognitionBatchImageState[]
  image: { width: number; height: number; name: string }
  mode: 'handwritten' | 'printed'
  blockedCode: string | null
  createdAt: string
  regions: RecognitionBatchRegion[]
}
export interface RecognitionBatchSummary {
  historyRevision?: number
  historyTitle?: string | null
  id: string
  status: BatchStatus
  mode: 'handwritten' | 'printed'
  image: { name: string }
  imageCount?: number
  regionCount: number
  createdAt: string
}
export interface RecognitionBatchPage {
  items: RecognitionBatchSummary[]
  nextCursor: string | null
}

export interface RecognitionBatchImageState {
  id: string
  fileId: string
  position: number
  name: string
  width: number
  height: number
}
