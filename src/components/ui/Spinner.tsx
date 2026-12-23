export function Spinner({ size = "md", className = "" }: { size?: "sm" | "md" | "lg"; className?: string }) {
    const sizes = { sm: "w-4 h-4", md: "w-7 h-7", lg: "w-10 h-10" };
    return <div className={`flex items-center justify-center py-12 w-full ${className}`}><div className={`${sizes[size]} border-2 border-[#0038BC] border-t-transparent rounded-full animate-spin`} /></div>;
}