import { AlertCircle, CheckCircle2, X } from "lucide-react";
import { useFeedbackStore } from "../../store/feedback-store.js";
import { Button } from "./Button.js";
import { Dialog } from "./Dialog.js";

/** The messages in the corner and the confirmation window. Rendered once, in App. */
export function Feedback() {
  const { toasts, question, dismiss } = useFeedbackStore();
  return (
    <>
      <div role="status" aria-live="polite" className="pointer-events-none fixed inset-x-4 bottom-4 z-[80] space-y-2 sm:right-auto sm:w-96">
        {toasts.map((t) => (
          <div key={t.id} className="pointer-events-auto flex animate-rise items-start gap-3 rounded-tile bg-ink p-4 text-sm text-white shadow-float">
            {t.tone === "success" ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" /> : <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger-400" aria-hidden="true" />}
            <p className="min-w-0 flex-1 break-words">{t.tone === "error" && <span className="sr-only">Error: </span>}{t.message}</p>
            <button type="button" aria-label="Dismiss" onClick={() => dismiss(t.id)} className="-m-1 rounded p-1 text-white/70 hover:text-white focus-visible:outline-white"><X className="size-4" aria-hidden="true" /></button>
          </div>
        ))}
      </div>
      {question && (
        <Dialog title={question.title} onClose={() => question.answer(false)} footer={<><Button variant="outline" data-autofocus onClick={() => question.answer(false)}>Cancel</Button><Button variant={question.danger ? "danger" : "primary"} onClick={() => question.answer(true)}>{question.action}</Button></>}>
          <p>{question.body}</p>
        </Dialog>
      )}
    </>
  );
}
