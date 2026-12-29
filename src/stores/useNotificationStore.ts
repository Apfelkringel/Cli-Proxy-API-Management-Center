/**
 * 通知状态管理
 * 替代原项目中的 showNotification 方法
 */

import { create } from 'zustand';
import type { ReactNode } from 'react';
import type { Notification, NotificationType } from '@/types';
import { generateId } from '@/utils/helpers';
import { NOTIFICATION_DURATION_MS } from '@/utils/constants';

export interface ConfirmationOptions {
  title?: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: 'danger' | 'primary' | 'secondary';
  onConfirm: () => void | Promise<void>;
  onCancel?: () => void;
}

interface NotificationState {
  sessionRevision: number;
  clearSession: () => void;
  notifications: Notification[];
  confirmation: {
    id: number;
    isOpen: boolean;
    isLoading: boolean;
    options: ConfirmationOptions | null;
  };
  showNotification: (message: string, type?: NotificationType, duration?: number) => void;
  removeNotification: (id: string) => void;
  showConfirmation: (options: ConfirmationOptions) => void;
  hideConfirmation: (expectedId?: number) => void;
  setConfirmationLoading: (loading: boolean, expectedId?: number) => void;
}

let nextConfirmationId = 1;

export const useNotificationStore = create<NotificationState>((set, get) => ({
  sessionRevision: 0,
  clearSession: () =>
    set((state) => ({
      sessionRevision: state.sessionRevision + 1,
      notifications: [],
      confirmation: {
        id: nextConfirmationId++,
        isOpen: false,
        isLoading: false,
        options: null,
      },
    })),
  notifications: [],
  confirmation: {
    id: 0,
    isOpen: false,
    isLoading: false,
    options: null,
  },

  showNotification: (message, type = 'info', duration = NOTIFICATION_DURATION_MS) => {
    const id = generateId();
    const notification: Notification = {
      id,
      message,
      type,
      duration,
    };

    set((state) => ({
      notifications: [...state.notifications, notification],
    }));

    // NotificationContainer owns readable-time expiry and cleans up timers on unmount.
    // Keeping timers out of the store allows hover/focus/hidden-tab pauses.
  },

  removeNotification: (id) => {
    set((state) => ({
      notifications: state.notifications.filter((n) => n.id !== id),
    }));
  },

  showConfirmation: (options) => {
    const previous = get().confirmation;
    const previousOnCancel = previous.isOpen ? previous.options?.onCancel : undefined;
    set({
      confirmation: {
        id: nextConfirmationId++,
        isOpen: true,
        isLoading: false,
        options,
      },
    });
    if (previousOnCancel) {
      try {
        previousOnCancel();
      } catch (error) {
        console.error('Replaced confirmation cancel callback failed:', error);
      }
    }
  },

  hideConfirmation: (expectedId) => {
    set((state) => {
      if (expectedId !== undefined && state.confirmation.id !== expectedId) {
        return state;
      }
      return {
        confirmation: {
          ...state.confirmation,
          isOpen: false,
          isLoading: false,
          options: null,
        },
      };
    });
  },

  setConfirmationLoading: (loading, expectedId) => {
    set((state) => {
      if (expectedId !== undefined && state.confirmation.id !== expectedId) {
        return state;
      }
      return {
        confirmation: {
          ...state.confirmation,
          isLoading: loading,
        },
      };
    });
  },
}));
