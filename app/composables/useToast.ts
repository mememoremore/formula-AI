export function useToast(scope?: string) {
  const key = scope ? 'toast-' + scope : 'toast'
  const message = useState(key + '-message', () => '')
  const timestamp = useState(key + '-timestamp', () => 0)

  function showToast(text: string) {
    message.value = text.trimEnd().replace(/。+$|(?<!\.)\.$/u, '')
    timestamp.value = Date.now()
  }

  return { message, timestamp, showToast }
}
