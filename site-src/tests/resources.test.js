import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ResourcesBand } from '../src/components/InfoSections.jsx';
import { LangProvider } from '../src/i18n/LangContext.jsx';
import { STRINGS } from '../src/i18n/strings.js';
import { ToolsProvider } from '../src/state/ToolsContext.jsx';

describe('figure resources', () => {
  it.each(['zh', 'en'])('links the OSB viewer, shows the BCP DR1 viewer as pending, opens video in a modal in %s', (lang) => {
    const html = renderToStaticMarkup(
      createElement(LangProvider, { initialLang: lang },
        createElement(ToolsProvider, null, createElement(ResourcesBand))),
    );
    expect(html).toContain('href="https://nadc.china-vo.org/data/dustmaps/OSBs" target="_blank" rel="noopener noreferrer"');
    // 待上线: no link to the DR1 viewer on the main site
    expect(html).not.toContain('3d-bubbles-viewer');
    expect(html).toContain(`res-item--pending" aria-disabled="true">`);
    expect(html).toContain(STRINGS[lang].comingSoon);
    for (const name of lang === 'zh'
      ? ['开放超泡交互式展示', '空泡捕手计划DR1交互式展示']
      : ['Open Superbubbles · Interactive Viewer', 'Bubble Catcher Project DR1 · Interactive Viewer']) {
      expect(html).toContain(name);
    }
    const gallery = STRINGS[lang].resources[2];
    const movie = gallery.items.find((item) => item.open === 'video');
    const button = html.match(/<button\b[^>]*>[\s\S]*?<\/button>/g).find((element) => element.includes(movie.name));
    expect(button).toBeDefined();
    expect(html).not.toContain('<video');
    expect(html).not.toContain('dust-flythrough.mp4');
    expect(html).toContain(STRINGS[lang].resources[2].items[0].name);
  });
});

describe('bubble plotter (03)', () => {
  it.each(['zh', 'en'])('is shown as pending and cannot be opened in %s', async (lang) => {
    const { BcpSection } = await import('../src/components/ShowcaseSections.jsx');
    const html = renderToStaticMarkup(
      createElement(LangProvider, { initialLang: lang },
        createElement(ToolsProvider, null, createElement(BcpSection))),
    );
    expect(html).toMatch(/<button[^>]*disabled[^>]*>[^<]*<\/button>/);
    expect(html).toContain(STRINGS[lang].comingSoon);
    expect(html).not.toContain(STRINGS[lang].featEnter);
  });
});
