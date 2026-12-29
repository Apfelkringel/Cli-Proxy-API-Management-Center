import type { LiteralDraftRow } from '@/components/providers/sensitiveReplacementDraft';
import type { VisualConfigValues } from '@/types/visualConfig';
import type { ConfigValidationErrors, LiteralDraftField } from './validationTypes';

/** 分区组件的统一签名：受控于 useVisualConfig 的表单值 + 补丁式 onChange。 */
export type ConfigSectionProps = {
  values: VisualConfigValues;
  validationErrors?: ConfigValidationErrors;
  disabled: boolean;
  /** 仅首载入场为 true（页面挂载时捕获），tab 切换不重播。 */
  animateIn?: boolean;
  onChange: (patch: Partial<VisualConfigValues>) => void;
  /** Rows with duplicate keys, kept outside `values` because a map cannot hold them. */
  literalDrafts?: Partial<Record<LiteralDraftField, LiteralDraftRow[]>>;
  onLiteralDraftChange?: (field: LiteralDraftField, rows: LiteralDraftRow[] | null) => void;
};
