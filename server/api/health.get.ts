import { readFile } from 'node:fs/promises'
import type { HealthResponse } from '../../shared/types/api'

/** Liveness only; the release marker is written after all services pass readiness. */
export default defineEventHandler(async (event): Promise<HealthResponse> => {
  if (process.env.FORMULA_RELEASE_MARKER) {
    const release = await readFile(process.env.FORMULA_RELEASE_MARKER, 'utf8').catch(() => '')
    if (/^\d+-\d+$/.test(release.trim())) {
      setResponseHeader(event, 'X-Formula-Release', release.trim())
    }
  }

  return { status: 'ok', app: 'Formula AI' }
})
