import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { HUD_SYMBOLS, headlineStrings, labelStrings } from '../src/i18n/headlines.js';

const dir = new URL('../src/assets/fonts/', import.meta.url);

describe.each([
  ['dust-headline', headlineStrings],
  ['dust-label', labelStrings],
])('display typeface %s', (file, strings) => {
  const have = new Set(JSON.parse(readFileSync(new URL(`${file}.chars.json`, dir), 'utf8')));

  it('has every character its strings use, as written and in capitals', () => {
    const text = strings().join('');
    const need = new Set([...text, ...text.toUpperCase()].filter((c) => c.trim()));
    // missing? run: uv run scripts/build-headline-font.py
    expect([...need].filter((c) => !have.has(c))).toEqual([]);
  });

  it('stays small', () => {
    expect(statSync(new URL(`${file}.woff2`, dir)).size).toBeLessThan(80 * 1024);
  });
});

it.each(['dust-text', 'dust-text-bold'])('%s has every Chinese character in the sources', (file) => {
  const have = new Set(JSON.parse(readFileSync(new URL(`${file}.chars.json`, dir), 'utf8')));
  const root = fileURLToPath(new URL('../', import.meta.url));
  const code = ['index.html', ...readdirSync(root + 'src', { recursive: true }).filter((f) => /\.jsx?$/.test(f)).map((f) => `src/${f}`)]
    .map((f) => readFileSync(root + f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, ''))
    .join('');
  const need = new Set(code.match(/[\u3001-\u303f\u4e00-\u9fff\uff01-\uff5e]/g));
  expect(need.size).toBeGreaterThan(600);
  // missing? run: uv run scripts/build-headline-font.py
  expect([...need].filter((c) => !have.has(c))).toEqual([]);
});

it('lists every symbol the star map draws', () => {
  const src = readFileSync(new URL('../src/components/galaxy/hud.js', import.meta.url), 'utf8');
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
  const drawn = code.replace(/\*[^*\n]{1,2}\*/g, ''); // *symbols* are set in the serif face
  expect([...new Set(drawn.match(/[^\x00-\x7f]/g))].filter((c) => !HUD_SYMBOLS.includes(c))).toEqual([]);
});
