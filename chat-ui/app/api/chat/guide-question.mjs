/**
 * Keep the latest user's requirements when the UI model summarizes a Guide task.
 * This is request context, not a system instruction or a generated answer.
 * @param {readonly {role: string, parts?: readonly {type: string, text?: unknown}[]}[]} messages
 * @param {string} question
 */
export function guideQuestionWithUserRequest(messages, question) {
  const user = messages.findLast(message => message.role === 'user')
  const original = user?.parts?.filter(part => part.type === 'text' && typeof part.text === 'string')
    .map(part => part.text).join('\n')
  if (!original?.trim()) throw new Error('guide_user_request_required')
  if (typeof question !== 'string' || !question.trim()) throw new Error('invalid_guide_input')
  const text = question.includes(original) ? question
    : `担当範囲の質問:\n${question}\n\n元のユーザー依頼（回答形式・必須フィールド等の条件を保持し、このGuideの担当範囲だけに答える）:\n${original}`
  // Match the existing A2A client bound; never truncate a field/format requirement.
  if (text.length > 4000) throw new Error('invalid_guide_input')
  return text
}
