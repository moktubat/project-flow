import React from "react";
import { cx } from "../../lib/cx.js";
import { daysUntil } from "../../lib/format.js";

export type Tone = "neutral" | "primary" | "success" | "warning" | "danger";
const TONES: Record<Tone, string> = {
  neutral: "bg-line text-ink",
  primary: "bg-primary-100 text-primary-800",
  success: "bg-success-100 text-success-800",
  warning: "bg-warning-100 text-warning-800",
  danger: "bg-danger-100 text-danger-700",
};

export function Badge({ tone = "neutral", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <span className={cx("inline-flex h-5 shrink-0 items-center rounded-full px-2 text-tag font-semibold whitespace-nowrap", TONES[tone], className)}>{children}</span>;
}

const STATUS: Record<string, Tone> = {
  "To Do": "neutral", "In Progress": "primary", Review: "warning", Done: "success",
  Planning: "neutral", Active: "primary", "On hold": "warning", Completed: "success", "On track": "success", "At risk": "warning", Overdue: "danger",
  APPROVED: "success", PENDING: "warning", REJECTED: "danger", INACTIVE: "neutral",
};
const PRIORITY: Record<string, Tone> = { Low: "neutral", Medium: "neutral", High: "warning", Critical: "danger" };
const ACCOUNT_LABEL: Record<string, string> = { APPROVED: "Active", PENDING: "Pending", REJECTED: "Denied", INACTIVE: "Deactivated" };

export const statusTone = (status: string): Tone => STATUS[status] ?? "neutral";
export const StatusBadge = ({ status }: { status: string }) => <Badge tone={statusTone(status)}>{ACCOUNT_LABEL[status] ?? status}</Badge>;
export const PriorityBadge = ({ priority }: { priority: string }) => <Badge tone={PRIORITY[priority] ?? "neutral"}>{priority}</Badge>;
export function OverdueBadge({ dueDate }: { dueDate: string }) {
  const days = -daysUntil(dueDate);
  return <Badge tone="danger">Overdue by {days} {days === 1 ? "day" : "days"}</Badge>;
}
