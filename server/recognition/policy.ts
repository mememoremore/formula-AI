/** The local CPU model can take several minutes; the queue lease must outlive this deadline. */
export const recognitionDeadlineMs = 300_000
export const recognitionQueuePolicy = {
  expireInSeconds: 360,
  retryDelay: 180,
} as const
