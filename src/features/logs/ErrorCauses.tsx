/** Says in plain words why requests failed and what helps. */

import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/Button';
import { modelName } from '@/features/usage/usageModel';
import { useApiKeyForModels } from '@/hooks/useApiKeysForModels';
import { logsApi, type ErrorLogFile } from '@/services/api/logs';
import { useAuthStore, useModelsStore } from '@/stores';
import {
  alternativeModels,
  groupFailures,
  readErrorLog,
  type ErrorCause,
  type FailureGroup,
} from './model/errorCauses';
import styles from './ErrorCauses.module.scss';

/** Each log holds a whole request, so only the newest ones are read. */
const MAX_LOGS = 20;

const CAUSE_LINKS: Partial<Record<ErrorCause, string>> = {
  limit: '/quota',
  auth: '/auth-files',
};

function useFailureGroups(logs: ErrorLogFile[]): FailureGroup[] | null {
  const [groups, setGroups] = useState<FailureGroup[] | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const newest = [...logs]
      .sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0))
      .slice(0, MAX_LOGS);
    void Promise.all(
      newest.map((file) =>
        logsApi.previewLog(file, undefined, controller.signal).then(
          (text) => [{ file, request: readErrorLog(text) }],
          // Too large or already rotated away; the file list still offers it.
          () => []
        )
      )
    ).then((failures) => {
      if (!controller.signal.aborted) setGroups(groupFailures(failures.flat()));
    });
    return () => controller.abort();
  }, [logs]);

  return groups;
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
  const groups = useFailureGroups(logs);
  const offered = useOfferedModels(groups?.some(({ cause }) => cause === 'model') ?? false);

  if (!groups) return <p className={styles.loading}>{t('loading')}</p>;

  const formatTime = (seconds: number) =>
    new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' }).format(
      seconds * 1000
    );

  return (
    <>
      {logs.length > MAX_LOGS && (
        <p className={styles.sample}>{t('sample', { total: MAX_LOGS })}</p>
      )}
      <ul className={styles.causes}>
        {groups.map((group) => {
          const { cause, model, program, message, count, latest } = group;
          const link = CAUSE_LINKS[cause];
          const alternatives = cause === 'model' && model ? alternativeModels(model, offered) : [];
          return (
            <li key={latest.name} className={styles.cause}>
              <div className={styles.text}>
                <h3>{t(`cause_${cause}`)}</h3>
                <p className={styles.facts}>
                  {model && <span title={model}>{modelName(model)}</span>}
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
