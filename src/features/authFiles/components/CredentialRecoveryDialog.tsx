import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { InfoTip, Tooltip } from '@/components/ui/Tooltip';
import { IconExternalLink, IconLoader2 } from '@/components/ui/icons';
import { getAuthFileIcon } from '@/features/authFiles/constants';
import { deriveAuthFileIdentity } from '@/features/authFiles/identity';
import { validateRecoveryCallback } from '@/features/authFiles/recoveryValue';
import { createOAuthAttempts, type OAuthAttempt } from '@/features/oauth/oauthAttempts';
import { splitAuthUrl } from '@/features/oauth/flowView';
import { CopyButton } from '@/features/oauth/components/CopyButton';
import { DialogTitle } from '@/features/oauth/components/OAuthFlowDialog';
import dialogStyles from '@/features/oauth/components/OAuthFlowDialog.module.scss';
import { captureCredentialRecovery } from '@/services/api/credentialRecovery';
import { apiClient } from '@/services/api/client';
import { useAuthStore, useThemeStore } from '@/stores';
import type { AuthFileItem } from '@/types/authFile';
import { getErrorMessage } from '@/utils/helpers';
import { isSafeHttpUrl } from '@/utils/safeUrl';
import styles from './CredentialRecoveryDialog.module.scss';

type Login = { state: string; url: string; code?: string };
type Phase = 'starting' | 'wait' | 'success' | 'error';
type Feedback = { tone: 'success' | 'error'; text: string };

/**
 * Targeted re-sign-in for one credential. Opening the dialog is the intent, so the session
 * starts immediately; the backend binds it to this credential and updates it in place.
 * Each run owns one attempt: closing, retrying or switching connection cancels it.
 */
export function CredentialRecoveryDialog({
  file,
  revision,
  onClose,
  onRefresh,
}: {
  file: AuthFileItem;
  revision: number;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const { t } = useTranslation();
  const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
  const [run, setRun] = useState(0);
  const [phase, setPhase] = useState<Phase>('starting');
  const [login, setLogin] = useState<Login>();
  const [error, setError] = useState('');
  const [pollError, setPollError] = useState('');
  const [callback, setCallback] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<Feedback>();
  const submittingRef = useRef(false);
  const cancelSessionRef = useRef<() => void>(() => {});
  const [attempts] = useState(() =>
    createOAuthAttempts({
      setTimeout: (cb, ms) => window.setTimeout(cb, ms),
      clearTimeout: (id) => window.clearTimeout(id),
    })
  );
  // The list reload after sign-in hands us a new `file` object and the parent passes fresh
  // callbacks each render; neither may restart the session, so the run effect reads refs.
  const latest = useRef({ file, onRefresh, t });
  useEffect(() => {
    latest.current = { file, onRefresh, t };
  });

  useEffect(() => {
    const unsubscribe = useAuthStore.subscribe((current, prev) => {
      if (
        current.isAuthenticated !== prev.isAuthenticated ||
        current.apiBase !== prev.apiBase ||
        current.managementKey !== prev.managementKey ||
        revision !== apiClient.getConnectionRevision()
      ) {
        attempts.invalidateAll();
        onClose();
      }
    });
    return unsubscribe;
  }, [attempts, onClose, revision]);

  const startStatusPolling = (
    attempt: OAuthAttempt,
    api: ReturnType<typeof captureCredentialRecovery>,
    state: string,
    isCurrent: () => boolean
  ) => {
    const fail = (message: string) => {
      if (!isCurrent()) return;
      setPollError('');
      setError(message);
      setPhase('error');
    };
    attempt.poll(
      () => api.status(state, attempt.signal),
      (status) => {
        if (!isCurrent()) return false;
        if (status.status === 'wait') {
          setPollError('');
          return true;
        }
        cancelSessionRef.current = () => {}; // The server closed the session itself.
        if (status.status === 'ok' && !status.error) {
          setPollError('');
          setPhase('success');
        } else {
          fail(status.error || latest.current.t('common.error'));
        }
        latest.current.onRefresh();
        return false;
      },
      (err) => {
        if (!isCurrent()) return;
        // Keep the callback form reachable on transient polling errors while the session lives.
        setPollError(getErrorMessage(err, latest.current.t('common.error')));
      },
      3000
    );
  };

  useEffect(() => {
    if (revision !== apiClient.getConnectionRevision()) return;
    const { file: target, t: tr } = latest.current;
    const attempt = attempts.begin('recovery');
    const current = () => attempt.isCurrent() && revision === apiClient.getConnectionRevision();
    const api = captureCredentialRecovery(target, current);
    cancelSessionRef.current = () => {};
    const fail = (message: string) => {
      if (!current()) return;
      setPollError('');
      setError(message);
      setPhase('error');
    };

    // Deferred one tick: an immediate unmount (StrictMode's double effect, a quick close)
    // clears the timer before any server session exists.
    const timer = window.setTimeout(async () => {
      try {
        const res = await api.start();
        const state = res.state;
        if (state) {
          cancelSessionRef.current = () => void api.cancel(state).catch(() => {});
          if (!current()) {
            cancelSessionRef.current();
            return;
          }
        }
        if (!current()) return;
        const safeUrl = isSafeHttpUrl(res.url) ? res.url.trim() : '';
        if (!state || !safeUrl) {
          fail(tr('auth_login.missing_state'));
          return;
        }
        setLogin({ state, url: safeUrl, code: res.user_code });
        setPollError('');
        setPhase('wait');
        startStatusPolling(attempt, api, state, current);
      } catch (err) {
        fail(getErrorMessage(err, tr('common.error')));
      }
    }, 0);

    return () => {
      window.clearTimeout(timer);
      attempt.invalidate();
      submittingRef.current = false;
      cancelSessionRef.current();
      cancelSessionRef.current = () => {};
    };
  }, [attempts, revision, run]);

  const retry = () => {
    setLogin(undefined);
    setError('');
    setPollError('');
    setCallback('');
    submittingRef.current = false;
    setSubmitting(false);
    setFeedback(undefined);
    setPhase('starting');
    setRun((value) => value + 1);
  };

  const submit = async () => {
    const attempt = attempts.get('recovery');
    if (
      !attempt ||
      !login ||
      submitting ||
      submittingRef.current ||
      revision !== apiClient.getConnectionRevision()
    ) {
      return;
    }
    const provider = String(file.type ?? file.provider ?? '');
    if (validateRecoveryCallback(provider, callback, login.state)) {
      setFeedback({ tone: 'error', text: t('recovery.wrongCallback') });
      return;
    }
    const current = () => attempt.isCurrent() && revision === apiClient.getConnectionRevision();
    submittingRef.current = true;
    setSubmitting(true);
    setFeedback(undefined);
    try {
      const api = captureCredentialRecovery(file, current);
      await api.callback(callback.trim(), attempt.signal);
      if (current()) {
        setFeedback({ tone: 'success', text: t('auth_login.oauth_callback_success') });
        setCallback('');
        if (!attempt.isPolling()) {
          setPollError('');
          startStatusPolling(attempt, api, login.state, current);
        }
      }
    } catch (err) {
      if (current()) setFeedback({ tone: 'error', text: getErrorMessage(err, t('common.error')) });
    } finally {
      if (current()) {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const identity = deriveAuthFileIdentity(file);
  const account = identity.kind === 'fileName' ? file.name : identity.primary || file.name;
  const inFlow = phase === 'starting' || phase === 'wait';

  return (
    <Modal
      open
      onClose={onClose}
      width={500}
      className={dialogStyles.dialog}
      title={
        <DialogTitle
          title={t('recovery.sign_in')}
          caption={account}
          icon={getAuthFileIcon(String(file.type ?? file.provider ?? ''), resolvedTheme) ?? ''}
        />
      }
      footer={
        inFlow ? (
          <div className={dialogStyles.statusBar} data-tone={pollError ? 'error' : 'waiting'}>
            <p className={dialogStyles.statusText} role="status" aria-live="polite">
              {phase === 'wait' ? (
                <span className={dialogStyles.statusDot} aria-hidden="true" />
              ) : (
                <IconLoader2 size={14} className={dialogStyles.spinning} aria-hidden="true" />
              )}
              <span className={dialogStyles.statusLabel}>
                {pollError || t(phase === 'wait' ? 'auth_login.tile_waiting' : 'siwc.starting')}
              </span>
            </p>
            {pollError ? (
              <button type="button" className={dialogStyles.ghost} onClick={retry}>
                {t('auth_login.restart_login')}
              </button>
            ) : (
              <button type="button" className={dialogStyles.ghost} onClick={onClose}>
                {t('common.cancel')}
              </button>
            )}
          </div>
        ) : undefined
      }
    >
      <div className={dialogStyles.view} key={inFlow ? 'flow' : phase}>
        {inFlow && (
          <div className={dialogStyles.stack}>
            {pollError && (
              <div className={dialogStyles.alert} role="alert">
                {pollError}
              </div>
            )}
            <SignInSteps
              login={login}
              callback={callback}
              submitting={submitting}
              feedback={feedback}
              onCallbackChange={(value) => {
                setCallback(value);
                if (feedback?.tone === 'error') setFeedback(undefined);
              }}
              onSubmit={() => void submit()}
            />
          </div>
        )}

        {phase === 'error' && (
          <div className={dialogStyles.stack}>
            <div className={dialogStyles.alert} role="alert">
              {error}
            </div>
            <div>
              <button type="button" className={dialogStyles.primary} onClick={retry}>
                {t('auth_login.restart_login')}
              </button>
            </div>
          </div>
        )}

        {phase === 'success' && (
          <div className={dialogStyles.result} role="status">
            <svg className={dialogStyles.successMark} viewBox="0 0 52 52" aria-hidden="true">
              <circle className={dialogStyles.successRing} cx="26" cy="26" r="24" />
              <path className={dialogStyles.successCheck} d="M16 27l7 7 14-15" />
            </svg>
            <div className={dialogStyles.resultTitle}>{t('recovery.signed_in')}</div>
            <div className={dialogStyles.resultActions}>
              <button type="button" className={dialogStyles.primary} onClick={onClose}>
                {t('siwc.done')}
              </button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

function SignInSteps({
  login,
  callback,
  submitting,
  feedback,
  onCallbackChange,
  onSubmit,
}: {
  login: Login | undefined;
  callback: string;
  submitting: boolean;
  feedback: Feedback | undefined;
  onCallbackChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const { t } = useTranslation();
  const inputId = useId();
  const feedbackId = useId();
  const safeUrl = isSafeHttpUrl(login?.url) ? login!.url.trim() : undefined;
  const parts = safeUrl ? splitAuthUrl(safeUrl) : null;
  const openTitle = t('auth_login.step_open_auth_page');
  return (
    <ol className={dialogStyles.steps}>
      <Step
        title={openTitle}
        tip={<InfoTip content={t('recovery.sign_in_hint')} label={openTitle} />}
      >
        <div className={dialogStyles.urlField} aria-busy={!safeUrl}>
          {parts && safeUrl ? (
            <Tooltip content={safeUrl}>
              <span className={dialogStyles.urlText}>
                <span className={dialogStyles.urlHost}>{parts.host}</span>
                <span className={dialogStyles.urlRest}>{parts.rest}</span>
              </span>
            </Tooltip>
          ) : (
            <span className={dialogStyles.urlSkeleton} aria-label={t('siwc.starting')} />
          )}
          {safeUrl && <CopyButton value={safeUrl} label={t('siwc.copy')} />}
        </div>
        <div>
          {safeUrl ? (
            <a
              className={`${dialogStyles.primary} ${styles.openLink}`}
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              {t('siwc.open')}
              <IconExternalLink size={14} aria-hidden="true" />
            </a>
          ) : (
            <button type="button" className={dialogStyles.primary} disabled>
              {t('siwc.open')}
              <IconExternalLink size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </Step>
      {login?.code ? (
        <Step title={t('auth_login.step_enter_device_code')}>
          <div className={dialogStyles.codeRow}>
            <output className={dialogStyles.code} aria-label={t('auth_login.device_code_label')}>
              {login.code}
            </output>
            <CopyButton value={login.code} label={t('auth_login.device_code_copy')} showLabel />
          </div>
        </Step>
      ) : (
        <Step title={t('auth_login.oauth_callback_label')} titleFor={inputId}>
          <form
            className={dialogStyles.callbackRow}
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit();
            }}
          >
            <input
              id={inputId}
              className={`input ${dialogStyles.callbackInput}`}
              value={callback}
              onChange={(event) => onCallbackChange(event.target.value)}
              placeholder={t('auth_login.oauth_callback_placeholder')}
              disabled={!login || submitting}
              autoComplete="off"
              spellCheck={false}
              aria-invalid={feedback?.tone === 'error'}
              aria-describedby={feedback ? feedbackId : undefined}
            />
            <button
              type="submit"
              className={dialogStyles.secondary}
              disabled={!login || submitting || !callback.trim()}
            >
              {submitting && (
                <IconLoader2 size={14} className={dialogStyles.spinning} aria-hidden="true" />
              )}
              {t('siwc.submit')}
            </button>
          </form>
          {feedback && (
            <p
              id={feedbackId}
              className={
                feedback.tone === 'error'
                  ? dialogStyles.feedbackError
                  : dialogStyles.feedbackSuccess
              }
              role={feedback.tone === 'error' ? 'alert' : 'status'}
            >
              {feedback.text}
            </p>
          )}
        </Step>
      )}
    </ol>
  );
}

function Step({
  title,
  titleFor,
  tip,
  children,
}: {
  title: string;
  titleFor?: string;
  tip?: ReactNode;
  children: ReactNode;
}) {
  return (
    <li className={dialogStyles.step}>
      <span className={dialogStyles.stepIndex} aria-hidden="true" />
      <div className={dialogStyles.stepBody}>
        <div className={dialogStyles.stepHead}>
          {titleFor ? (
            <label className={dialogStyles.stepTitle} htmlFor={titleFor}>
              {title}
            </label>
          ) : (
            <span className={dialogStyles.stepTitle}>{title}</span>
          )}
          {tip}
        </div>
        {children}
      </div>
    </li>
  );
}
