import { useEffect, useState } from "react";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { Calendar } from "lucide-react";
import { format, parse, isValid } from "date-fns";
import { PickerButton } from "./PickerButton.js";

const toDate = (day: string): Date | null => {
  const d = day ? parse(day, "yyyy-MM-dd", new Date()) : null;
  return d && isValid(d) ? d : null;
};
const fromDate = (d: Date | null) => (d && isValid(d) ? format(d, "yyyy-MM-dd") : "");
const show = (d: Date) => format(d, "d MMM yyyy");

interface DateRange { start: string; end: string }

/** Calls onChange when both dates are chosen, or when cleared. */
export function DateRangePicker({ value, onChange, label }: { value: DateRange; onChange: (range: DateRange) => void; label?: string }) {
  const [[start, end], setDraft] = useState<[Date | null, Date | null]>([toDate(value.start), toDate(value.end)]);
  useEffect(() => { setDraft([toDate(value.start), toDate(value.end)]); }, [value.start, value.end]);
  return (
    <DatePicker
      selectsRange
      startDate={start ?? undefined}
      endDate={end ?? undefined}
      onChange={([s, e]: [Date | null, Date | null]) => { setDraft([s, e]); if (s && e) onChange({ start: fromDate(s), end: fromDate(e) }); }}
      customInput={<PickerButton icon={Calendar} label={label} emptyText="Choose dates" text={start ? `${show(start)} – ${end ? show(end) : "…"}` : undefined} onClear={() => { setDraft([null, null]); onChange({ start: "", end: "" }); }} />}
      popperPlacement="bottom-start"
      portalId="datepicker-portal"
      wrapperClassName="w-full"
    />
  );
}

export function SingleDatePicker({ value, onChange, label, placeholder = "Choose a date" }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string }) {
  const selected = toDate(value);
  return (
    <DatePicker
      selected={selected}
      onChange={(d: Date | null) => onChange(fromDate(d))}
      customInput={<PickerButton icon={Calendar} label={label} emptyText={placeholder} text={selected ? show(selected) : undefined} onClear={() => onChange("")} />}
      popperPlacement="bottom-start"
      portalId="datepicker-portal"
      wrapperClassName="w-full"
    />
  );
}
