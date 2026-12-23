import { AlertCircle, CheckCircle2, Info } from "lucide-react";
type AlertType = "error" | "success" | "info";
const STYLES: Record<AlertType, string> = { error: "bg-red-50 border-red-200 text-red-700", success: "bg-green-50 border-green-200 text-green-700", info: "bg-blue-50 border-blue-200 text-blue-700" };
const ICONS: Record<AlertType, React.ElementType> = { error: AlertCircle, success: CheckCircle2, info: Info };

export function Alert({ type = "error", message, className = "" }: { type?: AlertType; message: string | null; className?: string }) {
    if (!message) return null;
    const Icon = ICONS[type];
    return <div className={`flex items-start gap-2.5 p-3 border rounded-lg text-sm ${STYLES[type]} ${className}`} role="alert"><Icon className="w-4 h-4 shrink-0 mt-0.5" /><span>{message}</span></div>;
}