import type { ErrorLogFile } from '@/services/api/logs';
import { isRecord } from '@/utils/helpers';
import { groupFailures, type FailedRequest, type FailureGroup } from './errorCauses';

/** Each log holds a whole request, so only the newest ones are read. */
export const MAX_ERROR_CAUSE_LOGS = 20;
/** Matches backend default `cfg.ErrorLogsMaxFiles = 10` when retention isn't overridden. */
export const DEFAULT_ERROR_LOGS_RETENTION = 10;

export interface ErrorCauseSummary {
  groups: FailureGroup[];
  skippedLarge: number;
}

export type ErrorPreviewOutcome =
  | { kind: 'ok'; file: ErrorLogFile; request: FailedRequest }
  | { kind: 'skipped_large' }
  | { kind: 'ignored' };

export function summarizeErrorPreviews(outcomes: readonly ErrorPreviewOutcome[]): ErrorCauseSummary {
  const failures: { file: ErrorLogFile; request: FailedRequest }[] = [];
  let skippedLarge = 0;
  for (const outcome of outcomes) {
    if (outcome.kind === 'ok') failures.push({ file: outcome.file, request: outcome.request });
    else if (outcome.kind === 'skipped_large') skippedLarge += 1;
  }
  return { groups: groupFailures(failures), skippedLarge };
}

export function resolveErrorLogsRetentionLimit(rawConfig?: Record<string, unknown>): number {
  const readPositiveInt = (value: unknown): number | null => {
    const parsed =
      typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
    return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
  };
  if (rawConfig) {
    const direct = readPositiveInt(rawConfig['error-logs-max-files']);
    if (direct !== null) return direct;
    const obs = isRecord(rawConfig.observability) ? rawConfig.observability : null;
    const logs = obs && isRecord(obs.logs) ? obs.logs : null;
    const nested = logs ? readPositiveInt(logs['error-logs-max-files']) : null;
    if (nested !== null) return nested;
  }
  return DEFAULT_ERROR_LOGS_RETENTION;
}

export type ErrorSampleNotice =
  | { key: 'sample'; params: { total: number } }
  | { key: 'sample_notice'; params: { count: number } }
  | null;

export function getErrorSampleNotice(
  logCount: number,
  retentionLimit = DEFAULT_ERROR_LOGS_RETENTION
): ErrorSampleNotice {
  if (logCount > MAX_ERROR_CAUSE_LOGS) {
    return { key: 'sample', params: { total: MAX_ERROR_CAUSE_LOGS } };
  }
  if (logCount > 0 && logCount >= retentionLimit) {
    return { key: 'sample_notice', params: { count: logCount } };
  }
  return null;
}
