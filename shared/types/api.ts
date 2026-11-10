/** Contracts shared by account tasks and their inference adapters. */
export type RecognitionMode = 'handwritten' | 'printed'

export interface RecognitionResult {
  requestId: string
  latex: string
  modelVersion: string
  isMock: boolean
  confidence?: number
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface FormulaContext {
  versionId: string
  latex: string
}

export interface ChatRequest {
  responseKind?: 'TEXT' | 'FORMULA_EXPLANATION'
  promptVersion?: string | null
  baseExplanation?: { question: string; answer: string }
  formula?: FormulaContext
  messages: ChatMessage[]
}

export interface HealthResponse {
  status: 'ok'
  app: string
}
