export interface UploadPreview {
  url: string
  name: string
  size: number
  mimeType: 'image/jpeg' | 'image/png'
}

/** Object URLs live for this browser session and are never written to localStorage. */
export function useUploadPreview() {
  const preview = useState<UploadPreview | null>('upload-preview', () => null)

  function replacePreview(value: UploadPreview | null) {
    if (preview.value?.url) URL.revokeObjectURL(preview.value.url)
    preview.value = value
  }

  return { preview, replacePreview }
}
