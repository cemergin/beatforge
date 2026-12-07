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
      if (e.key === 'Enter') { e.preventDefault(); onConfirm(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onConfirm, onCancel]);

  if (!open) return null;

  return (
    <div
      className="bf-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bf-confirm-title"
      onClick={(e) => { if (e.target === e.currentTarget) onCancel(); }}
    >
      <div className="bf-modal-card">
        <h2 id="bf-confirm-title" className="bf-modal-title">{title}</h2>
        <p className="bf-modal-body">{message}</p>
        <div className="bf-modal-actions">
          <button type="button" className="bf-modal-btn ghost" onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" className="bf-modal-btn primary" onClick={onConfirm} autoFocus>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
