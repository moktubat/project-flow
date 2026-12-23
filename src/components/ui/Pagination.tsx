import { ChevronLeft, ChevronRight } from "lucide-react";
import { IconButton } from "./Button.js";

export function Pagination({ page, totalPages, onPageChange }: { page: number; totalPages: number; onPageChange: (page: number) => void }) {
  if (totalPages <= 1) return null;
  return (
    <nav aria-label="Pages" className="flex items-center justify-center gap-2 text-xs font-medium text-muted">
      <IconButton icon={ChevronLeft} label="Previous page" disabled={page <= 1} onClick={() => onPageChange(page - 1)} />
      Page {page} of {totalPages}
      <IconButton icon={ChevronRight} label="Next page" disabled={page >= totalPages} onClick={() => onPageChange(page + 1)} />
    </nav>
  );
}
