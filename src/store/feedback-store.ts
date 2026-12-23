import { create } from "zustand";

interface Toast { id: number; message: string; tone: "success" | "error" }
interface Question { title: string; body: string; action: string; danger: boolean; answer: (yes: boolean) => void }
interface FeedbackState { toasts: Toast[]; question: Question | null; dismiss: (id: number) => void }

export const useFeedbackStore = create<FeedbackState>((set) => ({
  toasts: [],
  question: null,
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));

let nextId = 1;
/** Shows a short message in the corner. Errors stay a little longer. */
export function notify(message: string, tone: Toast["tone"] = "success") {
  const id = nextId++;
  useFeedbackStore.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, message, tone }] }));
  setTimeout(() => useFeedbackStore.getState().dismiss(id), tone === "error" ? 8000 : 4000);
}
export const notifyError = (err: unknown, fallback = "Something went wrong. Please try again.") =>
  notify((typeof err === "string" ? err : (err as Error)?.message) || fallback, "error");

/** Asks the person to confirm. Resolves to true only when they choose the action. */
export function askToConfirm({ title, body, action, danger = true }: { title: string; body: string; action: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    useFeedbackStore.getState().question?.answer(false);
    const answer = (yes: boolean) => { useFeedbackStore.setState({ question: null }); resolve(yes); };
    useFeedbackStore.setState({ question: { title, body, action, danger, answer } });
  });
}
