import { ArrowLeft } from "lucide-react";

export const BackLink = ({ to, children }: { to: string; children: string }) => (
  <a href={`#/${to}`} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted transition-colors hover:text-ink"><ArrowLeft className="size-4" aria-hidden="true" />{children}</a>
);
