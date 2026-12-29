import { describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { createElement } from 'react';
import {
  getOverlayStackIndex,
  isTopOverlay,
  pushOverlay,
  removeOverlay,
} from '../src/components/ui/dialogStack';
import { CardLayoutSwitch } from '../src/components/ui/CardLayoutSwitch';
import { SelectionCheckbox } from '../src/components/ui/SelectionCheckbox';
import { LoadingSpinner } from '../src/components/ui/LoadingSpinner';
import { Input } from '../src/components/ui/Input';
import { Select } from '../src/components/ui/Select';
import { AutocompleteInput } from '../src/components/ui/AutocompleteInput';
import '../src/i18n';

describe('Wave 2 UI primitive, overlay stack, and accessibility fixes', () => {
  test('dialogStack tracks topmost overlay and lifts nested overlays cleanly', () => {
    pushOverlay('sheet-1');
    expect(isTopOverlay('sheet-1')).toBe(true);
    expect(getOverlayStackIndex('sheet-1')).toBe(0);

    pushOverlay('modal-2');
    expect(isTopOverlay('sheet-1')).toBe(false);
    expect(isTopOverlay('modal-2')).toBe(true);
    expect(getOverlayStackIndex('modal-2')).toBe(1);

    removeOverlay('modal-2');
    expect(isTopOverlay('sheet-1')).toBe(true);
    removeOverlay('sheet-1');
  });

  test('CardLayoutSwitch and SelectionCheckbox omit native title attributes and use valid markup', () => {
    const switchHtml = renderToStaticMarkup(
      createElement(CardLayoutSwitch, { value: 'even', onChange: () => {} })
    );
    expect(switchHtml).not.toContain(' title="');
    expect(switchHtml).toContain('aria-label=');

    const checkboxHtml = renderToStaticMarkup(
      createElement(SelectionCheckbox, {
        checked: true,
        onChange: () => {},
        label: 'Select all',
        title: 'Hint text',
      })
    );
    expect(checkboxHtml).not.toContain(' title="');
    expect(checkboxHtml).not.toContain('<div');
    expect(checkboxHtml).toContain('aria-hidden="true"');
  });

  test('LoadingSpinner exposes an accessible status label', () => {
    const html = renderToStaticMarkup(createElement(LoadingSpinner));
    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label=');
  });

  test('Input renders alert role on error and reserves right padding when rightElement is set', () => {
    const html = renderToStaticMarkup(
      createElement(Input, {
        label: 'API Key',
        error: 'Invalid key',
        rightElement: createElement('span', null, 'x'),
      })
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('padding-right:36px');
  });

  test('Select and AutocompleteInput expose valid combobox ARIA attributes and label linkage', () => {
    const selectHtml = renderToStaticMarkup(
      createElement(Select, {
        value: 'a',
        options: [
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ],
        onChange: () => {},
        ariaLabel: 'Choose option',
      })
    );
    expect(selectHtml).toContain('role="combobox"');
    expect(selectHtml).toContain('aria-haspopup="listbox"');

    const autoHtml = renderToStaticMarkup(
      createElement(AutocompleteInput, {
        label: 'Model',
        value: '',
        onChange: () => {},
        options: ['gpt-5', 'claude-4'],
        error: 'Required',
      })
    );
    expect(autoHtml).toContain('role="combobox"');
    expect(autoHtml).toContain('aria-autocomplete="list"');
    expect(autoHtml).toContain('for="');
    expect(autoHtml).toContain('role="alert"');
  });
});
