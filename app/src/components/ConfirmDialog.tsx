import { useEffect } from 'react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/** Themed in-app confirmation modal — replaces blocking window.confirm()
 *  so PWA / mobile users get a native-feeling prompt that never freezes audio. */
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'Continue',
  cancelLabel = 'Cancel',
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); onCancel(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="bf-confirm-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bf-confirm-title"
      onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div className="bf-confirm-card">
        <h2 id="bf-confirm-title" className="bf-confirm-title">{title}</h2>
        <p className="bf-confirm-body">{message}</p>
        <div className="bf-confirm-actions">
          <button type="button" className="bf-confirm-btn ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="bf-confirm-btn primary" onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
