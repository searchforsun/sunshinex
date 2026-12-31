import type { A2uiActionEnvelope, SurfaceDataModelPayload } from './protocol';

/** 把标准 A2UI action 转写为可回放的用户消息文本（进入模型上下文：固定词英文单语）。 */
export function actionToUserMessage(envelope: A2uiActionEnvelope, dataModel?: SurfaceDataModelPayload): string {
  const action = envelope.action;
  const head = typeof action.userMessage === 'string' && action.userMessage.trim() !== ''
    ? action.userMessage.trim()
    : `UI action: ${action.name}`;
  const lines = [
    head,
    '',
    '<details><summary>UI action details</summary>',
    '',
    '```a2ui-action',
    JSON.stringify(envelope, null, 2),
    '```',
  ];
  if (dataModel !== undefined) {
    lines.push('', '```a2ui-data-model', JSON.stringify(dataModel), '```');
  }
  lines.push('', '</details>');
  return lines.join('\n');
}
