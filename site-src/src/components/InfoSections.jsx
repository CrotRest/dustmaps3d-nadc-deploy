import { useLang } from '../i18n/LangContext.jsx';
import { useTools } from '../state/ToolsContext.jsx';
import {
  BIBTEX,
  CITATION_AUTHORS,
  CITATION_JOURNAL,
  CITATION_TAIL,
  CITED_BY_URL,
  CODE_SNIPPET,
  PAPERS,
  PIP_COMMAND,
} from '../data/content.js';
import CopyButton from './ui/CopyButton.jsx';
import RichText from './ui/RichText.jsx';
import SkillPrompt from './ui/SkillPrompt.jsx';
import SectionHeader from './SectionHeader.jsx';
import './InfoSections.css';

/** Section 06 — pip install + usage snippet, and the three skills (install prompts for an AI, sources on GitHub). */
export function PackageSection() {
  const { t } = useLang();
  return (
    <section id="package" className="package">
      <div className="info-head">
        <div className="kicker">06 · {t.pkgTitle}</div>
        <h2 className="section-title info-head__title">{t.pkgTitle}</h2>
        <p className="info-head__sub">{t.pkgSub}</p>
      </div>
      <div className="code-card">
        <div className="code-card__row">
          <div className="code-card__label">{t.install}</div>
          <CopyButton className="code-card__copy" getText={() => PIP_COMMAND} />
        </div>
        <pre className="code-card__pip">{PIP_COMMAND}</pre>
        <div className="code-card__label code-card__label--usage">{t.usage}</div>
        <pre className="code-card__code">{CODE_SNIPPET}</pre>
      </div>
      <div id="skills" className="skills">
        <h3 className="skills__title">{t.skillsTitle}</h3>
        <p className="skills__sub">{t.skillsSub}</p>
        <SkillPrompt which="all" className="skills__all" />
        <ol className="skills__list">
          {t.skills.map((s, i) => (
            <li key={s.name} className="skill-row">
              <span className="skill-row__no">{String(i + 1).padStart(2, '0')}</span>
              <span className="skill-row__name">{s.name}</span>
              <span className="skill-row__desc">
                {s.desc}
                <SkillPrompt which={i} className="skill-row__prompt" />
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Section 07 — how to cite. */
export function CiteSection() {
  const { t } = useLang();
  return (
    <section id="cite" className="cite">
      <div className="cite__head">
        <div className="info-head info-head--flush">
          <div className="kicker">07 · {t.citeTitle}</div>
          <h2 className="section-title info-head__title">{t.citeTitle}</h2>
          <p className="info-head__sub">{t.citeSub}</p>
        </div>
        <CopyButton className="cite__copy" getText={() => BIBTEX} />
      </div>
      <div className="card cite__card">
        <p className="cite__ref">
          {CITATION_AUTHORS} <em>{CITATION_JOURNAL}</em>
          {CITATION_TAIL}
        </p>
        <pre className="cite__bib">{BIBTEX}</pre>
      </div>
      <Papers />
      <CitedBy />
    </section>
  );
}

/** The group's papers built on the map; the Nature one is set apart with a gold rule and a free-to-read link. */
function Papers() {
  const { t } = useLang();
  return (
    <div className="papers" id="papers">
      <h3 className="cited__title">{t.papersTitle}</h3>
      <p className="papers__sub">{t.papersSub}</p>
      <ul className="papers__list">
        {PAPERS.map((p) => {
          const doiUrl = `https://doi.org/${p.doi}`;
          return (
            <li key={p.id} className={`paper${p.featured ? ' paper--featured' : ''}`}>
              <div className="paper__meta">
                <span className={p.journal === 'Nature' ? 'paper__journal nature' : 'paper__journal'}>{p.journal}</span>
                <span className="paper__year">{p.year}</span>
                {p.featured && <span className="paper__new">{t.paperNew}</span>}
                <span className="paper__role">{t.paperRoles[p.role]}</span>
              </div>
              <a className="paper__title" href={p.readUrl || doiUrl} target="_blank" rel="noopener noreferrer">
                {p.title}
              </a>
              <div className="paper__authors">
                {p.authors} · <em>{p.ref}</em>
              </div>
              <div className="paper__links">
                {p.readUrl && (
                  <a className="paper__read" href={p.readUrl} target="_blank" rel="noopener noreferrer">
                    {t.paperRead} ↗
                  </a>
                )}
                <a className="paper__doi" href={doiUrl} target="_blank" rel="noopener noreferrer">
                  doi:{p.doi}
                </a>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** Papers that cite this work: one link to their list on ADS, which stays current by itself. */
function CitedBy() {
  const { t } = useLang();
  return (
    <div className="cited" id="citations">
      <h3 className="cited__title">{t.citedTitle}</h3>
      <a className="cited__link" href={CITED_BY_URL} target="_blank" rel="noopener noreferrer">
        {t.citedLink} ↗
      </a>
    </div>
  );
}

/** One resource row: an external link (`href`) or a button opening a modal (`open`). */
function ResourceItem({ item }) {
  const { openModal } = useTools();
  const { t } = useLang();
  if (item.pending) {
    // not live yet: shown greyed out, no link
    return (
      <li>
        <div className="res-item res-item--pending" aria-disabled="true">
          <span className="res-item__main">
            <span className="res-item__name">{item.name}</span>
            <span className="res-item__fmt">{item.fmt}</span>
          </span>
          <span className="res-item__meta">{t.comingSoon}</span>
        </div>
      </li>
    );
  }
  const body = (
    <>
      <span className="res-item__main">
        <span className="res-item__name">{item.name}</span>
        <span className="res-item__fmt">{item.fmt}</span>
      </span>
      <span className="res-item__meta">
        {item.size ? `${item.size} · ` : ''}
        {item.open ? '→' : '↗'}
      </span>
    </>
  );
  return (
    <li>
      {item.open ? (
        <button type="button" className="res-item res-item--link" onClick={() => openModal(item.open)}>
          {body}
        </button>
      ) : (
        <a className="res-item res-item--link" href={item.href} target="_blank" rel="noopener noreferrer">
          {body}
        </a>
      )}
    </li>
  );
}

/** Section 08, a full-width band: data downloads (incl. the reddening packages), documentation and the figure gallery. */
export function ResourcesBand() {
  const { t } = useLang();
  return (
    <div id="resources" className="resources">
      <div className="resources__inner">
        <div className="resources__kicker-row">
          <span className="resources__kicker">08 · {t.resKicker}</span>
        </div>
        <h3 className="resources__title">{t.resTitle}</h3>
        <div className="resources__grid">
          {t.resources.map((r) => (
            <div key={r.title} className="res-card">
              <div className="res-card__head">
                <div className="res-card__title">{r.title}</div>
              </div>
              <p className="res-card__desc">{r.desc}</p>
              <ul className="res-card__items">
                {r.items.map((item) => (
                  <ResourceItem key={item.name} item={item} />
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="resources__note">{t.resNote}</div>
      </div>
    </div>
  );
}

/** Section 09 + footer. */
export function ContactAndFooter() {
  const { t } = useLang();
  return (
    <div className="container">
      <section id="contact" className="contact">
        <div className="kicker">09 · {t.contactTitle}</div>
        <h2 className="contact__title">{t.contactTitle}</h2>
        <div className="contact__list">
          {t.contacts.map((c) => (
            <a key={c.email} href={`mailto:${c.email}`} className="contact__chip">
              <span className="contact__who">
                <span className="contact__name">{c.name}</span>
                {c.role && <span className="contact__role">{c.role}</span>}
              </span>
              <span className="contact__email">{c.email}</span>
            </a>
          ))}
        </div>
      </section>
      <footer className="footer">
        <span>{t.footer}</span>
        <p className="footer__galaxy">
          <RichText text={t.footerGalaxy} />
        </p>
      </footer>
    </div>
  );
}
