/** Says in plain words why requests failed and what helps. */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { Tooltip } from '@/components/ui/Tooltip';
import { modelName } from '@/features/usage/usageModel';
import { useApiKeyForModels } from '@/hooks/useApiKeysForModels';
import { logsApi, LogPreviewTooLargeError, type ErrorLogFile } from '@/services/api/logs';
import { useAuthStore, useConfigStore, useModelsStore } from '@/stores';
import { alternativeModels, readErrorLog, type ErrorCause } from './model/errorCauses';
import {
  getErrorSampleNotice,
  MAX_ERROR_CAUSE_LOGS,
  resolveErrorLogsRetentionLimit,
  summarizeErrorPreviews,
  type ErrorCauseSummary,
  type ErrorPreviewOutcome,
} from './model/errorCausesSummary';
import styles from './ErrorCauses.module.scss';

const CAUSE_LINKS: Partial<Record<ErrorCause, string>> = {
  limit: '/quota',
  auth: '/auth-files',
};

function useFailureGroups(logs: ErrorLogFile[]): ErrorCauseSummary | null {
  const [summary, setSummary] = useState<ErrorCauseSummary | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const newest = [...logs]
      .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0))
      .slice(0, MAX_ERROR_CAUSE_LOGS);
    void Promise.all(
      newest.map((file): Promise<ErrorPreviewOutcome> =>
        logsApi.previewLog(file, undefined, controller.signal).then(
          (text) => ({ kind: 'ok', file, request: readErrorLog(text) }),
          (err: unknown) =>
            err instanceof LogPreviewTooLargeError
              ? { kind: 'skipped_large' }
              : { kind: 'ignored' }
        )
      )
    ).then((outcomes) => {
      if (!controller.signal.aborted) setSummary(summarizeErrorPreviews(outcomes));
    });
    return () => controller.abort();
  }, [logs]);

  return summary;
}

/** Asked only when a model was missing. */
function useOfferedModels(needed: boolean): string[] {
  const apiBase = useAuthStore((state) => state.apiBase);
  const models = useModelsStore((state) => state.models);
  const fetchModels = useModelsStore((state) => state.fetchModels);
  const resolveApiKey = useApiKeyForModels();

  useEffect(() => {
    // Without the list the hint just names no alternatives.
    if (needed && apiBase) void fetchModels(apiBase, resolveApiKey).catch(() => {});
  }, [needed, apiBase, fetchModels, resolveApiKey]);

  return models.map(({ name }) => name);
}

interface ErrorCausesProps {
  logs: ErrorLogFile[];
  onOpen: (log: ErrorLogFile) => void;
}

export function ErrorCauses({ logs, onOpen }: ErrorCausesProps) {
  const { t, i18n } = useTranslation('errors');
  const rawConfig = useConfigStore((state) => state.config?.raw);
  const summary = useFailureGroups(logs);
  const groups = summary?.groups ?? null;
  const skippedLarge = summary?.skippedLarge ?? 0;
  const offered = useOfferedModels(groups?.some(({ cause }) => cause === 'model') ?? false);

  if (!groups) return <p className={styles.loading}>{t('loading')}</p>;

  const retentionLimit = resolveErrorLogsRetentionLimit(rawConfig);
  const sampleNotice = getErrorSampleNotice(logs.length, retentionLimit);

  const formatTime = (seconds: number) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      seconds * 1000
    );

  return (
    <>
      {sampleNotice && (
        <p className={styles.sample}>
          {sampleNotice.key === 'sample'
            ? t('sample', sampleNotice.params)
            : t('sample_notice', sampleNotice.params)}
        </p>
      )}
      {skippedLarge > 0 && (
        <p className={styles.sample} role="status">
          {t('skipped_large', { count: skippedLarge })}
        </p>
      )}
      <ul className={styles.causes}>
        {groups.map((group) => {
          const { cause, model, program, message, count, latest } = group;
          const link = CAUSE_LINKS[cause];
          const alternatives = cause === 'model' && model ? alternativeModels(model, offered) : [];
          const displayModel = model ? modelName(model) : null;
          const showModelTooltip = Boolean(model && displayModel && displayModel !== model);
          return (
            <li key={latest.name} className={styles.cause}>
              <div className={styles.text}>
                <h3>{t(`cause_${cause}`)}</h3>
                <p className={styles.facts}>
                  {model && displayModel && (
                    <Tooltip content={showModelTooltip ? model : null}>
                      <span tabIndex={showModelTooltip ? 0 : undefined}>{displayModel}</span>
                    </Tooltip>
                  )}
                  {program && <span>{program}</span>}
                  <span>{t('times', { count })}</span>
                  {latest.modified && (
                    <span>{t('last', { time: formatTime(latest.modified) })}</span>
                  )}
                </p>
                <p>
                  {t(cause === 'rejected' && !message ? 'help_other' : `help_${cause}`)}
                  {alternatives.length > 0 &&
                    ` ${t('alternatives', { models: alternatives.join(', ') })}`}
                  {link && (
                    <>
                      {' '}
                      <Link to={link}>{t(`link_${cause}`)}</Link>
                    </>
                  )}
                </p>
                {message && <p className={styles.message}>{message}</p>}
              </div>
              <Button variant="secondary" size="sm" onClick={() => onOpen(latest)}>
                {t('open')}
              </Button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
