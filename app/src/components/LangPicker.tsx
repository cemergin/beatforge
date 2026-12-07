// Compact language picker dropdown for the top-bar / footer.
// Shows a single active-language button to keep header chrome calm,
// opening a clean popover with all 7 supported languages on click.

import { useEffect, useRef, useState } from 'react';
import { useLang, LANG_LABEL, LANG_NAME, SUPPORTED_LANGS } from '../i18n';

export function LangPicker() {
  const { lang, setLang } = useLang();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="bf-langdrop" ref={wrapRef}>
      <button
        type="button"
        className={`bf-langdrop-trigger ${open ? 'open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`Language: ${LANG_NAME[lang]}`}
        title={LANG_NAME[lang]}
      >
        <span className="bf-langdrop-flag">{LANG_LABEL[lang]}</span>
        <span className="bf-langdrop-code">{lang.toUpperCase()}</span>
        <span className="bf-langdrop-caret" aria-hidden="true">▾</span>
      </button>

      {open && (
        <div className="bf-langdrop-menu" role="listbox" aria-label="Language">
          {SUPPORTED_LANGS.map((l) => (
            <button
              key={l}
              type="button"
              role="option"
              aria-selected={lang === l}
              className={`bf-langdrop-item ${lang === l ? 'on' : ''}`}
              onClick={() => { setLang(l); setOpen(false); }}
            >
              <span className="bf-langdrop-flag">{LANG_LABEL[l]}</span>
              <span className="bf-langdrop-name">{LANG_NAME[l]}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
