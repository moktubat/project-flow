import React from "react";
export function EmptyState({ icon: Icon, title, subtitle, action, className = "" }: { icon: React.ElementType; title: string; subtitle?: string; action?: React.ReactNode; className?: string }) {
    return (
        <div className={`flex flex-col items-center justify-center py-16 text-center ${className}`}>
            <Icon className="w-10 h-10 text-[#D0D0D0] mb-3" />
            <p className="font-medium text-slate-600">{title}</p>
            {subtitle && <p className="text-sm text-[#A0A0A0] mt-1">{subtitle}</p>}
            {action && <div className="mt-4">{action}</div>}
        </div>
    );
}