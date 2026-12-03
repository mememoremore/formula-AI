import type { HealthResponse } from '../../shared/types/api'

/** Liveness only; dependency readiness belongs to each service's own checks. */
export default defineEventHandler((): HealthResponse => ({
  status: 'ok',
  app: 'Formula AI',
}))
