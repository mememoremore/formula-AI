export function displayConversationTitle(title: string) {
  return !title.trim() || ['未命名公式', '公式', '普通对话', 'AI 对话'].includes(title.trim())
    ? '对话'
    : title
}

export function conversationQuestionTitle(question: string) {
  const characters = Array.from(question.replace(/\s+/g, ' ').trim())
  return characters.length
    ? characters.slice(0, 24).join('') + (characters.length > 24 ? '…' : '')
    : '对话'
}

export function resolvedConversationTitle(
  title: string,
  custom: boolean,
  firstQuestion?: string | null,
) {
  return custom ? title : conversationQuestionTitle(firstQuestion ?? '')
}
