import type { ExamAnswer } from './types'

/** The same question asked of the new text and of the live one. */
export interface AnswerPair {
  now: ExamAnswer
  live: ExamAnswer | null
}

export const pairKey = (a: Pick<ExamAnswer, 'question_id' | 'item'>) => `${a.question_id} ${a.item.disguise ?? ''}`

/** The answers of one model. Asked several times, a question has as many pairs, in order. */
export function pairAnswers(answers: ExamAnswer[], model: number): AnswerPair[] {
  const live = new Map<string, ExamAnswer[]>()
  for (const a of answers) if (a.model === model && a.live) live.set(pairKey(a), [...(live.get(pairKey(a)) ?? []), a])
  return answers.filter((a) => a.model === model && !a.live).map((now) => ({ now, live: live.get(pairKey(now))?.shift() ?? null }))
}
