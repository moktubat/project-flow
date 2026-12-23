import { Workflow } from "lucide-react";

export function Logo({ large }: { large?: boolean }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span className={`inline-flex shrink-0 items-center justify-center rounded-control bg-primary-700 text-white ${large ? "size-10" : "size-8"}`}><Workflow className={large ? "size-5" : "size-4"} aria-hidden="true" /></span>
      <span className={large ? "text-lg font-semibold" : "text-base font-semibold"}>ProjectFlow</span>
    </span>
  );
}
