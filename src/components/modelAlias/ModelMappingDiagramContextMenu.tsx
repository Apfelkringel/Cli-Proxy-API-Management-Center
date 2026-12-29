import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import type { TFunction } from 'i18next';
import type { ContextMenuState } from './ModelMappingDiagramTypes';
import { clampContextMenuPosition } from './diagramData';
import styles from './ModelMappingDiagram.module.scss';

interface DiagramContextMenuProps {
  contextMenu: ContextMenuState | null;
  t: TFunction;
  onRequestClose: () => void;
  onAddAlias?: () => void;
  onRenameAlias?: (alias: string) => void;
  onOpenAliasSettings?: (alias: string) => void;
  onDeleteAlias?: (alias: string) => void;
  onEditProvider?: (provider: string) => void;
  onDeleteProvider?: (provider: string) => void;
  onOpenSourceSettings?: (sourceId: string) => void;
}

type MenuActionItem = {
  id: string;
  label: string;
  danger?: boolean;
  onSelect: () => void;
};

export function DiagramContextMenu({
  contextMenu,
  t,
  onRequestClose,
  onAddAlias,
  onRenameAlias,
  onOpenAliasSettings,
  onDeleteAlias,
  onEditProvider,
  onDeleteProvider,
  onOpenSourceSettings,
}: DiagramContextMenuProps) {
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [clamped, setClamped] = useState<{ x: number; y: number; left: number; top: number } | null>(
    null
  );

  const groups: MenuActionItem[][] = (() => {
    if (!contextMenu) return [];
    const { type, data } = contextMenu;
    if (type === 'background') {
      return onAddAlias
        ? [[{ id: 'add-alias', label: t('oauth_model_alias.diagram_add_alias'), onSelect: onAddAlias }]]
        : [];
    }
    if (type === 'alias' && data) {
      const primary: MenuActionItem[] = [];
      if (onRenameAlias) {
        primary.push({
          id: 'rename-alias',
          label: t('oauth_model_alias.diagram_rename'),
          onSelect: () => onRenameAlias(data),
        });
      }
      if (onOpenAliasSettings) {
        primary.push({
          id: 'alias-settings',
          label: t('oauth_model_alias.diagram_settings'),
          onSelect: () => onOpenAliasSettings(data),
        });
      }
      const destructive: MenuActionItem[] = onDeleteAlias
        ? [
            {
              id: 'delete-alias',
              label: t('oauth_model_alias.diagram_delete_alias'),
              danger: true,
              onSelect: () => onDeleteAlias(data),
            },
          ]
        : [];
      return [primary, destructive].filter((group) => group.length > 0);
    }
    if (type === 'provider' && data) {
      const primary: MenuActionItem[] = onEditProvider
        ? [{ id: 'edit-provider', label: t('common.edit'), onSelect: () => onEditProvider(data) }]
        : [];
      const destructive: MenuActionItem[] = onDeleteProvider
        ? [
            {
              id: 'delete-provider',
              label: t('oauth_model_alias.delete'),
              danger: true,
              onSelect: () => onDeleteProvider(data),
            },
          ]
        : [];
      return [primary, destructive].filter((group) => group.length > 0);
    }
    if (type === 'source' && data && onOpenSourceSettings) {
      return [
        [
          {
            id: 'source-settings',
            label: t('oauth_model_alias.diagram_settings'),
            onSelect: () => onOpenSourceSettings(data),
          },
        ],
      ];
    }
    return [];
  })();

  const hasItems = groups.length > 0;

  useEffect(() => {
    if (!contextMenu || !hasItems) return;
    const handleClick = (event: globalThis.MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        onRequestClose();
      }
    };
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onRequestClose();
    };
    document.addEventListener('mousedown', handleClick);
    document.addEventListener('keydown', handleEscape, true);
    return () => {
      document.removeEventListener('mousedown', handleClick);
      document.removeEventListener('keydown', handleEscape, true);
    };
  }, [contextMenu, hasItems, onRequestClose]);

  useLayoutEffect(() => {
    if (!contextMenu || !hasItems || !menuRef.current) return;
    const rect = menuRef.current.getBoundingClientRect();
    const pos = clampContextMenuPosition(
      contextMenu.x,
      contextMenu.y,
      rect.width,
      rect.height,
      window.innerWidth,
      window.innerHeight
    );
    setClamped({ x: contextMenu.x, y: contextMenu.y, left: pos.left, top: pos.top });
    const firstItem = menuRef.current.querySelector<HTMLButtonElement>('[role="menuitem"]');
    firstItem?.focus({ preventScroll: true });
  }, [contextMenu, hasItems]);

  if (!contextMenu || !hasItems) return null;

  const position =
    clamped && clamped.x === contextMenu.x && clamped.y === contextMenu.y
      ? { top: clamped.top, left: clamped.left }
      : { top: contextMenu.y, left: contextMenu.x };

  const handleMenuKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? []
    );
    if (items.length === 0) return;
    const currentIndex = items.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      items[(currentIndex + 1) % items.length]?.focus();
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      items[(currentIndex - 1 + items.length) % items.length]?.focus();
    } else if (event.key === 'Home') {
      event.preventDefault();
      items[0]?.focus();
    } else if (event.key === 'End') {
      event.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const menu = (
    <div
      ref={menuRef}
      role="menu"
      className={styles.contextMenu}
      style={position}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={handleMenuKeyDown}
    >
      {groups.map((group, groupIndex) => (
        <div key={group[0].id}>
          {groupIndex > 0 && <div role="separator" className={styles.menuDivider} />}
          {group.map((item) => (
            <button
              key={item.id}
              type="button"
              role="menuitem"
              className={`${styles.menuItem} ${item.danger ? styles.danger : ''}`.trim()}
              onClick={item.onSelect}
            >
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      ))}
    </div>
  );

  if (typeof document === 'undefined') return menu;
  return createPortal(menu, document.body);
}
