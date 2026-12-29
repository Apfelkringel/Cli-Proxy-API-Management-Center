import { describe, expect, test } from 'bun:test';

const themesCss = await Bun.file('src/styles/themes.scss').text();

const extractBlock = (selector: string): Record<string, string> => {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = themesCss.match(new RegExp(`^${escaped}\\s*\\{([\\s\\S]*?)\\n\\}`, 'm'));
  if (!match) throw new Error(`Block ${selector} not found in themes.scss`);
  return Object.fromEntries(
    [...match[1].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(([, key, val]) => [
      key.trim(),
      val.replace(/\/\/.*$/, '').trim(),
    ])
  );
};

const luminance = (hex: string) => {
  const clean = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map((offset) => {
    const c = parseInt(clean.slice(offset, offset + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

const contrast = (a: string, b: string) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('design system tokens', () => {
  const root = extractBlock(':root');
  const white = extractBlock("[data-theme='white']");
  const dark = extractBlock("[data-theme='dark']");

  test('core spacing, radius, border and control-height tokens are defined on :root', () => {
    for (const token of [
      '--space-1',
      '--space-2',
      '--space-3',
      '--space-4',
      '--space-5',
      '--space-6',
      '--content-max-width',
      '--page-gap',
      '--card-padding',
      '--card-padding-lg',
      '--card-gap',
      '--radius-xs',
      '--radius-sm',
      '--radius-control',
      '--radius-popover',
      '--radius-card',
      '--radius-pill',
      '--border-subtle',
      '--control-height-sm',
      '--control-height',
      '--control-height-lg',
      '--chrome-shadow',
      '--toggle-shadow',
    ]) {
      expect(root[token]).toBeTruthy();
    }
    expect(white['--border-subtle']).toBeTruthy();
    expect(dark['--border-subtle']).toBeTruthy();
    expect(dark['--chrome-shadow']).toBeTruthy();
    expect(dark['--toggle-shadow']).toBeTruthy();
  });

  for (const [name, tokens] of [
    ['light', root],
    ['white', white],
    ['dark', dark],
  ] as const) {
    test(`${name} theme tertiary text meets WCAG AA (4.5:1) on primary, secondary, and sidebar surfaces`, () => {
      const fg = tokens['--text-tertiary'];
      for (const surface of ['--bg-primary', '--bg-secondary', '--sidebar-bg']) {
        expect(contrast(fg, tokens[surface])).toBeGreaterThanOrEqual(4.5);
      }
    });

    test(`${name} theme status, viz, and solid button contrast tokens meet WCAG AA (4.5:1)`, () => {
      const vizSuccess = tokens['--viz-success'] ?? root['--viz-success'];
      const vizFailure = tokens['--viz-failure'] ?? root['--viz-failure'];
      for (const surface of ['--bg-primary', '--bg-secondary']) {
        expect(contrast(vizSuccess, tokens[surface])).toBeGreaterThanOrEqual(4.5);
        expect(contrast(vizFailure, tokens[surface])).toBeGreaterThanOrEqual(4.5);
      }
      const dangerSolid = tokens['--danger-solid'];
      const dangerSolidHover = tokens['--danger-solid-hover'];
      expect(contrast('#ffffff', dangerSolid)).toBeGreaterThanOrEqual(4.5);
      expect(contrast('#ffffff', dangerSolidHover)).toBeGreaterThanOrEqual(4.5);
      const primarySolidHover = tokens['--primary-solid-hover'].startsWith('#')
        ? tokens['--primary-solid-hover']
        : tokens['--primary-hover'];
      expect(contrast(tokens['--primary-contrast'], primarySolidHover)).toBeGreaterThanOrEqual(4.5);
    });
  }

  test('typography, header status indicators, and UI icons stay unified', async () => {
    const scssGlob = new Bun.Glob('src/**/*.{scss,css}');
    for await (const file of scssGlob.scan('.')) {
      const content = await Bun.file(file).text();
      expect(content).not.toMatch(/ui-rounded|SF Pro Rounded|Arial Rounded MT Bold/);
      expect(content).not.toMatch(/content:\s*['"]▍['"]/);
    }

    const iconsTsx = await Bun.file('src/components/ui/icons.tsx').text();
    expect(iconsTsx).toContain('export type IconSize = 14 | 16 | 20;');
    expect(iconsTsx).toContain('strokeWidth: 1.75');

    const mainLayoutTsx = await Bun.file('src/components/layout/MainLayout.tsx').text();
    expect(mainLayoutTsx).toContain('strokeWidth: 1.75');

    const tsxGlob = new Bun.Glob('src/**/*.tsx');
    for await (const file of tsxGlob.scan('.')) {
      const content = await Bun.file(file).text();
      expect(content).not.toMatch(/strokeWidth\s*[:=]\s*(?:['"]2['"]|\{2\}|2(?![.\d]))/);
    }
  });
});
