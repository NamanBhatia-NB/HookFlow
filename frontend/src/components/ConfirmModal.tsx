import { ReactNode } from "react";

interface ConfirmModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: ReactNode;
  confirmText?: string;
  cancelText?: string;
  variant?: "danger" | "primary";
  loading?: boolean;
}

export function ConfirmModal({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmText = "Confirm",
  cancelText = "Cancel",
  variant = "danger",
  loading = false,
}: ConfirmModalProps) {
  if (!isOpen) return null;

  const confirmBg = variant === "danger" ? "#dc2626" : "#2563eb";
  const confirmHover = variant === "danger" ? "#b91c1c" : "#1d4ed8";

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        <p className="modal-message">{message}</p>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={onClose} disabled={loading}>
            {cancelText}
          </button>
          <button
            type="button"
            onClick={() => { onConfirm(); onClose(); }}
            disabled={loading}
            style={{ background: confirmBg }}
            onMouseEnter={(e) => { (e.target as HTMLButtonElement).style.background = confirmHover; }}
            onMouseLeave={(e) => { (e.target as HTMLButtonElement).style.background = confirmBg; }}
          >
            {loading ? "Confirming..." : confirmText}
          </button>
        </div>
      </div>
    </div>
  );
}
