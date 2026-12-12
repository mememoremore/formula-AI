import {
  learningInputSchema,
  learningQuestionSchema,
  type LearningInput,
  type LearningQuestion,
} from '#shared/schemas/learning'
import { z } from 'zod'

export const learningEditorSchema = learningInputSchema.extend({
  questions: z.array(learningQuestionSchema.extend({ question: z.string().max(600) })).max(20),
})

export function filledLearningQuestions(questions: LearningQuestion[]) {
  return questions.filter((item) => item.question.trim() || item.answer.trim())
}

export function reviewableLearningQuestions(questions: LearningQuestion[]) {
  return questions.filter((item) => item.question.trim() && (item.answer.trim() || item.choice))
}

export function learningSaveInput(draft: LearningInput): LearningInput {
  return { ...draft, questions: filledLearningQuestions(draft.questions) }
}

export function copyLearningQuestion(item: LearningQuestion): LearningQuestion {
  if (!item.choice) return { ...item }
  return {
    ...item,
    choice: { ...item.choice, options: item.choice.options.map((option) => ({ ...option })) },
  }
}

export function defaultLearningQuestions(questions: LearningQuestion[]) {
  const result = questions.map(copyLearningQuestion)

  if (!result.length)
    result.push({ id: crypto.randomUUID(), question: '', answer: '', source: 'manual' })
  return result
}

export function restoredLearningQuestions(questions: LearningQuestion[]) {
  const filled = filledLearningQuestions(questions)

  return filled.length ? filled : defaultLearningQuestions(questions.slice(0, 1))
}

export function prependPracticeQuestions(
  generated: LearningQuestion[],
  existing: LearningQuestion[],
) {
  const ids = new Set(generated.map((item) => item.id))

  return [
    ...generated.map(copyLearningQuestion),
    ...filledLearningQuestions(existing).filter((item) => !ids.has(item.id)),
  ]
}
