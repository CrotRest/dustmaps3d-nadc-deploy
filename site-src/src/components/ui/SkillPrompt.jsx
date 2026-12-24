import { useCopy } from '../../hooks/useCopy.js';
import { useLang } from '../../i18n/LangContext.jsx';
import { skillPrompt } from '../../lib/skills.js';
import './SkillPrompt.css';

function CopyIcon() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <rect x="5.5" y="5.5" width="8" height="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M10.5 3.5v-2H2v8.5h2" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** One line of code with a solid copy key: copies the prompt that has an AI install a skill from GitHub. */
export default function SkillPrompt({ which, className = '' }) {
  const { t } = useLang();
  const [copied, copy] = useCopy();
  const { full, short } = skillPrompt(t, which);
  return (
    <div className={`skill-prompt ${className}`}>
      <code className="skill-prompt__text" title={full}>
        <span className="skill-prompt__caret" aria-hidden="true">
          ›
        </span>
        <span className="skill-prompt__short">{short}</span>
      </code>
      <button type="button" className={`skill-prompt__copy${copied ? ' is-done' : ''}`} aria-label={t.skillCopy} title={copied ? t.copied : t.skillCopy} onClick={() => copy(full)}>
        {copied ? '✓' : <CopyIcon />}
      </button>
    </div>
  );
}
