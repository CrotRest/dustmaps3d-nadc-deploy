// Every string set in the display typefaces, "Dust Headline" (var(--font-headline)) and its
// companion for small sizes, "Dust Label" (var(--font-label)). They are built for just these
// characters by scripts/build-headline-font.py; tests/headline-font.test.js fails when one of
// them lacks a character.
import { STRINGS } from './strings.js';

function collect(wanted) {
  const out = [];
  const walk = (node, key) => {
    if (typeof node === 'string') {
      if (wanted(key)) out.push(node);
    } else if (node && typeof node === 'object') {
      Object.entries(node).forEach(([k, v]) => walk(v, Array.isArray(node) ? key : k));
    }
  };
  Object.values(STRINGS).forEach((lang) => walk(lang, ''));
  return out;
}

export function headlineStrings() {
  // titles, the words of the buttons, the wordmark in the nav
  const wanted = [
    'resKicker', 'heroCta1', 'heroCta2', 'heroSkill', 'featEnter', 'comingSoon', 'copy', 'copied', 'computing', 'runBtn',
    'batchRun', 'batchSampleBtn', 'batchDownload', 'batchFileChoose', 'batchFileRun', 'plotGenerate', 'bcpRun', 'bcpDownload',
    'convertBtn', 'compute', 'sendToQuery', 'calc', 'paperRead', 'citedLink', 'docToggle', 'videoDownload',
  ];
  return [...collect((key) => /title$/i.test(key) || wanted.includes(key)), '3D Dust Map', '→↗↓'];
}

/** The read-outs on the star map (components/galaxy/hud.js) use these besides ASCII. */
export const HUD_SYMBOLS = '°′″−±≈·α';

export function labelStrings() {
  // nav links, the tag of the news line, tags of a paper
  const tags = collect((key) => /^nav[A-Z]/.test(key) || ['heroNews', 'paperNew'].includes(key));
  return [...tags, '中文', HUD_SYMBOLS];
}
