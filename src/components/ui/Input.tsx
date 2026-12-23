import React, { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { cx } from "../../lib/cx.js";
import { Field, useFieldInfo } from "./Field.js";

interface InputProps extends React.ComponentProps<"input"> { label?: string; error?: string; hint?: string; optional?: boolean }

export function Input({ label, error, hint, optional, id, ...props }: InputProps) {
  const inField = useFieldInfo();
  if (inField && !label) return <Control id={id} {...props} />;
  return <Field label={label} hint={hint} error={error} optional={optional} id={id}><Control {...props} /></Field>;
}

function Control({ className, type, id, ...props }: React.ComponentProps<"input">) {
  const field = useFieldInfo();
  const [visible, setVisible] = useState(false);
  const isPassword = type === "password";
  return (
    <div className="relative">
      <input {...field} {...(id ? { id } : {})} type={isPassword && visible ? "text" : type} className={cx("field", isPassword && "pr-11", className)} {...props} />
      {isPassword && (
        <button type="button" onClick={() => setVisible(!visible)} aria-label={visible ? "Hide password" : "Show password"} aria-pressed={visible} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center rounded-control text-muted transition-colors hover:text-ink">
          {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
        </button>
      )}
    </div>
  );
}
