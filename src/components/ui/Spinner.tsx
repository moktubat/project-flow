import { cx } from "../../lib/cx.js";

const SIZES = { sm: "size-4", md: "size-7", lg: "size-10" };
export function Spinner({ size = "md", className }: { size?: keyof typeof SIZES; className?: string }) {
  return (
    <div role="status" className={cx("flex w-full items-center justify-center py-12", className)}>
      <span aria-hidden="true" className={cx("animate-spin rounded-full border-2 border-primary border-t-transparent", SIZES[size])} />
      <span className="sr-only">Loading</span>
    </div>
  );
}

export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden="true" className={cx("animate-pulse rounded-tile bg-line", className)} />;
export const SkeletonRows = ({ rows = 5 }: { rows?: number }) => (
  <div role="status" className="space-y-2">
    <span className="sr-only">Loading</span>
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-14" />)}
  </div>
);
