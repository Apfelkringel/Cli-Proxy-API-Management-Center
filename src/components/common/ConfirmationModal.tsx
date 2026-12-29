import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { useNotificationStore, type ConfirmationOptions } from '@/stores/useNotificationStore';

export function ConfirmationModal() {
  const { t } = useTranslation();
  const confirmation = useNotificationStore((state) => state.confirmation);
  const hideConfirmation = useNotificationStore((state) => state.hideConfirmation);
  const setConfirmationLoading = useNotificationStore((state) => state.setConfirmationLoading);

  const { id, isOpen, isLoading, options } = confirmation;
  const [renderedOptions, setRenderedOptions] = useState<ConfirmationOptions | null>(options);
  const activeIdRef = useRef(id);

  useEffect(() => {
    activeIdRef.current = id;
    if (options) {
      setRenderedOptions(options);
    }
  }, [id, options]);

  const activeOptions = options ?? renderedOptions;

  const handleConfirm = useCallback(async () => {
    if (!options) return;
    const confirmationId = id;
    try {
      setConfirmationLoading(true, confirmationId);
      await options.onConfirm();
      hideConfirmation(confirmationId);
    } catch (error) {
      console.error('Confirmation action failed:', error);
    } finally {
      setConfirmationLoading(false, confirmationId);
    }
  }, [hideConfirmation, id, options, setConfirmationLoading]);

  const handleCancel = useCallback(() => {
    if (isLoading) return;
    const confirmationId = activeIdRef.current;
    const currentOptions = useNotificationStore.getState().confirmation.options;
    hideConfirmation(confirmationId);
    currentOptions?.onCancel?.();
  }, [hideConfirmation, isLoading]);

  if (!activeOptions) {
    return null;
  }

  const {
    title,
    message,
    confirmText,
    cancelText,
    variant = 'primary',
  } = activeOptions;

  return (
    <Modal
      open={isOpen && Boolean(options)}
      onClose={handleCancel}
      title={title}
      ariaLabel={t('common.confirm')}
      closeDisabled={isLoading}
    >
      {typeof message === 'string' ? (
        <p style={{ margin: '1rem 0' }}>{message}</p>
      ) : (
        <div style={{ margin: '1rem 0' }}>{message}</div>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '1rem', marginTop: '2rem' }}>
        <Button variant="ghost" onClick={handleCancel} disabled={isLoading}>
          {cancelText || t('common.cancel')}
        </Button>
        <Button variant={variant} onClick={() => void handleConfirm()} loading={isLoading}>
          {confirmText || t('common.confirm')}
        </Button>
      </div>
    </Modal>
  );
}
