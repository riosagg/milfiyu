import { useEffect, useId, useLayoutEffect, useRef } from "react";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  disabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  saveAction?: { label: string; onSave: () => void };
};

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  cancelLabel,
  disabled = false,
  onCancel,
  onConfirm,
  saveAction
}: ConfirmDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const bodyId = useId();

  useLayoutEffect(() => {
    if (!open) return;

    const previousFocus = document.activeElement;
    const dialog = dialogRef.current;
    (dialog?.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? dialog)?.focus();

    return () => {
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !disabled) {
        event.preventDefault();
        event.stopPropagation();
        onCancel();
      }

      if (event.key !== "Tab") return;
      const dialog = dialogRef.current;
      if (!dialog) return;

      const buttons = [...dialog.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
      const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
      const nextIndex = event.shiftKey
        ? (index <= 0 ? buttons.length - 1 : index - 1)
        : (index + 1) % buttons.length;
      event.preventDefault();
      (buttons[nextIndex] ?? dialog).focus();
    };
    const handleFocusIn = (event: FocusEvent) => {
      const dialog = dialogRef.current;
      if (dialog && event.target instanceof Node && !dialog.contains(event.target)) {
        (dialog.querySelector<HTMLButtonElement>("button:not(:disabled)") ?? dialog).focus();
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("focusin", handleFocusIn);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("focusin", handleFocusIn);
    };
  }, [disabled, onCancel, open]);

  if (!open) {
    return null;
  }

  return (
    <div className="confirm-dialog-backdrop" role="presentation">
      <div aria-modal="true" aria-labelledby={titleId} aria-describedby={bodyId} className="confirm-dialog" ref={dialogRef} role="dialog" tabIndex={-1}>
        <div className="confirm-dialog-title" id={titleId}>{title}</div>
        <p className="confirm-dialog-body" id={bodyId}>{body}</p>
        <div className="confirm-dialog-actions">
          <button className="compact-secondary-button" disabled={disabled} onClick={onCancel} type="button">
            {cancelLabel}
          </button>
          <button className="danger-button" disabled={disabled} onClick={onConfirm} type="button">
            {confirmLabel}
          </button>
          {saveAction && (
            <button className="compact-primary-button" disabled={disabled} onClick={saveAction.onSave} type="button">
              {saveAction.label}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
