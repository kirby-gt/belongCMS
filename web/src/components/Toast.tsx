import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";

interface ToastItem {
  id: number;
  message: string;
  tone: "success" | "error" | "info";
  linkTo?: string;
  linkLabel?: string;
}

interface ToastContextValue {
  notify: (
    message: string,
    options?: { tone?: ToastItem["tone"]; linkTo?: string; linkLabel?: string; durationMs?: number }
  ) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

let nextId = 1;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: number) => {
    setToasts((items) => items.filter((t) => t.id !== id));
  }, []);

  const notify = useCallback(
    (
      message: string,
      options?: { tone?: ToastItem["tone"]; linkTo?: string; linkLabel?: string; durationMs?: number }
    ) => {
      const id = nextId++;
      const tone = options?.tone ?? "success";
      const durationMs = options?.durationMs ?? 4000;
      setToasts((items) => [
        ...items,
        { id, message, tone, linkTo: options?.linkTo, linkLabel: options?.linkLabel },
      ]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss]
  );

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      {toasts.length > 0 && (
        <div className="toast-stack no-print" role="status" aria-live="polite">
          {toasts.map((t) => (
            <div key={t.id} className={`toast toast-${t.tone}`}>
              <span className="toast-msg">
                {t.message}
                {t.linkTo && t.linkLabel && (
                  <>
                    {" "}
                    <Link to={t.linkTo} className="toast-link" onClick={() => dismiss(t.id)}>
                      {t.linkLabel}
                    </Link>
                  </>
                )}
              </span>
              <button type="button" className="toast-close" aria-label="Dismiss" onClick={() => dismiss(t.id)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used within ToastProvider");
  return ctx;
}
