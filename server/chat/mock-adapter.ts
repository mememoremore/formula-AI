import {
  isFormulaRecommendation,
  type RecommendationItem,
} from '../../shared/schemas/formula-recommendations'
import { exactFormulaText } from '../../shared/schemas/formula-relations'
import { setTimeout as delay } from 'node:timers/promises'
import { mockChatText } from '../services/mock-chat'
import { z } from 'zod'
import type { ChatAdapter } from './adapter'

export const mockChatAdapter: ChatAdapter = {
  isMock: true,
  model: 'mock-chat-v1',
  async *stream(input, signal) {
    if (input.responseKind === 'KNOWLEDGE_BUILD') {
      const { focus, nodes } = z
        .object({
          focus: z.array(z.string()),
          nodes: z.array(z.object({ id: z.string(), name: z.string() })),
        })
        .parse(JSON.parse(input.messages.at(-1)?.content ?? '{}'))
      signal.throwIfAborted()
      const attributes = nodes
        .filter((node) => focus.includes(node.id))
        .map((node) => ({
          kind: 'attribute',
          node: node.id,
          name: '知识点',
          value: '模拟关联：' + node.name,
        }))
      const source = nodes.find((node) => focus.includes(node.id))
      const target = nodes.find((node) => node.id !== source?.id)
      const relations =
        source && target
          ? [
              {
                kind: 'relation',
                from: source.id,
                to: target.id,
                name: '模拟关联',
                basis: '这是测试用的关联依据。',
                direction: 'both',
                attributes: [],
              },
            ]
          : []
      yield {
        text: JSON.stringify({ candidates: [...attributes, ...relations] }),
        finishReason: 'stop',
      }
      return
    }
    if (
      input.responseKind === 'FORMULA_RECOMMENDATIONS' &&
      input.promptVersion === 'formula-recommendations-v2' &&
      input.formula?.id
    ) {
      const sourceIds = [input.formula.id]
      const candidates: RecommendationItem[] = [
        {
          kind: 'STRUCTURAL',
          sourceIds,
          title: '模拟结构示例',
          latex: 'a+b=b+a',
          reason: '演示交换运算顺序的写法。',
          conditions: '适用于满足交换律的加法。',
          steps: [{ latex: 'a+b=b+a', explanation: '加法结果保持不变。' }],
        },
        {
          kind: 'PRACTICE',
          sourceIds,
          title: '代入前检查条件',
          prompt: '代入数值前，需要先确认什么？',
          answer: '确认取值满足定义域和公式的适用条件。',
          explanation: '例如分式中分母为零的取值必须排除。',
        },
        {
          kind: 'EXPLORATION',
          sourceIds: [],
          title: '等差数列求和',
          latex: 'S_n=n(a_1+a_n)/2',
          reason: '用首项和末项的平均数求等差数列的总和。',
          conditions: '数列的每一项与前一项的差固定。',
          steps: [{ latex: '2S_n=n(a_1+a_n)', explanation: '正序和倒序相加，每一对的和相同。' }],
        },
      ]
      const source = exactFormulaText(input.formula.latex)
      const recommendations = candidates.filter(
        (item) => !isFormulaRecommendation(item) || item.latex !== source,
      )
      signal.throwIfAborted()
      yield { text: JSON.stringify({ recommendations }), finishReason: 'stop' }
      return
    }
    const text =
      input.responseKind === 'FORMULA_EXPLANATION'
        ? JSON.stringify({
            schemaVersion: 1,
            summary: '这是公式的模拟解释，不代表真实模型结论。',
            symbols: [],
            conditions: ['请核对公式适用条件。'],
            steps: [
              {
                title: '阅读公式',
                text: '先识别符号及运算关系。',
                latex: input.formula?.latex ?? 'x=1',
              },
            ],
            examples: [],
            warnings: ['当前使用模拟回答。'],
          })
        : input.responseKind === 'FORMULA_RECOMMENDATIONS'
          ? JSON.stringify({
              recommendations:
                exactFormulaText(input.formula?.latex ?? '') === 'a+b=b+a'
                  ? []
                  : [
                      {
                        kind: 'STRUCTURAL',
                        sourceIds: [input.formula?.id],
                        title: '模拟结构示例',
                        latex: 'a+b=b+a',
                        reason: '模拟推荐，仅用于演示保存流程；不是源公式的等价证明。',
                        conditions: '仅适用于满足交换律的加法；请人工核对，当前为模拟输出。',
                        steps: [
                          {
                            latex: 'a+b=b+a',
                            explanation: '演示交换次序的表达，不能据此证明源公式。',
                          },
                        ],
                      },
                    ],
            })
          : input.responseKind === 'LEARNING_QUESTIONS'
            ? JSON.stringify({
                questions: [
                  {
                    question: '用公式计算前，变量值应先做什么检查？',
                    choice: {
                      options: [
                        { text: '检查是否满足公式的使用条件' },
                        { text: '无需检查，选任何数代入', hint: '例如分母不能为零。' },
                      ],
                      correctIndex: 0,
                    },
                    explanation: '定义域和前提条件决定了代入结果是否有意义。',
                  },
                  {
                    question: '只代入一个数验证成功，能证明公式恒成立吗？',
                    choice: {
                      options: [
                        { text: '能', hint: '一个例子覆盖不了所有允许取值。' },
                        { text: '不能' },
                      ],
                      correctIndex: 1,
                    },
                    explanation: '单个例子可以用来检查写法，证明则需要覆盖全部允许的情况。',
                  },
                  {
                    question: '为什么用公式推导结果时，要先写清它的适用条件？',
                    answer: '为了确认每一步运算在给定取值范围内都有意义。',
                    explanation: '例如除以某个量前要确保它不为零，否则这一步无法成立。',
                  },
                ],
              })
            : mockChatText(input)
    for (let index = 0; index < text.length; index += 12) {
      await delay(40, undefined, { signal })
      yield { text: text.slice(index, index + 12) }
    }
    yield { text: '', finishReason: 'stop' }
  },
}
