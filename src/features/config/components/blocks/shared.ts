// 区块编辑器共享的纯工具（载荷/规则部分从旧 VisualConfigEditorBlocks 原样迁出，
// 独立成文件以规避组件文件导出非组件的 react-refresh 限制）。

import type { useTranslation } from 'react-i18next';
import type { PayloadModelEntry, PayloadParamValidationErrorCode } from '@/types/visualConfig';
import { VISUAL_CONFIG_PROTOCOL_OPTIONS } from '@/hooks/useVisualConfig';
import type { ConfigValidationErrorCode } from '../../validationTypes';

export function getValidationMessage(
  t: ReturnType<typeof useTranslation>['t'],
  errorCode?: ConfigValidationErrorCode | PayloadParamValidationErrorCode
) {
  if (!errorCode) return undefined;
  return t(`config_management.visual.validation.${errorCode}`);
}

export function buildProtocolOptions(
  t: ReturnType<typeof useTranslation>['t'],
  models: PayloadModelEntry[]
) {
  return withStoredValues(
    VISUAL_CONFIG_PROTOCOL_OPTIONS.map((option) => ({
      value: option.value,
      label: t(option.labelKey, { defaultValue: option.defaultLabel }),
    })),
    models.map((model) => model.protocol)
  );
}

/** Stored protocols the panel does not list stay selectable, so they are shown and kept. */
export function withStoredValues(
  options: Array<{ value: string; label: string }>,
  stored: Array<string | undefined>
) {
  const known = new Set(options.map((option) => option.value));
  const extra = [...new Set(stored)].filter(
    (value): value is string => Boolean(value?.trim()) && !known.has(value as string)
  );
  return [...options, ...extra.map((value) => ({ value, label: value }))];
}

/** API Key 强度条相邻两段点亮的间隔；4 段全亮 = 135ms + 段内 160ms，整组仍在 300ms 内 */
export const SEGMENT_STAGGER_MS = 45;

/**
 * 强度条段填充的起跑延迟：只有本次新增的段排队，已亮的段和熄灭都不延迟。
 * 因此「生成」一次点亮四段是依次的波，而键入让强度 +1 段是即时的。
 */
export function segmentFillDelayMs(
  index: number,
  segments: number,
  previousSegments: number
): number {
  const filled = index < segments;
  if (!filled || index < previousSegments) return 0;
  return (index - Math.max(previousSegments, 0)) * SEGMENT_STAGGER_MS;
}
