import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { Clock } from "lucide-react";
import { parse, format, isValid } from "date-fns";
import { PickerButton } from "./PickerButton.js";

/** Works with 24-hour "HH:mm" text. */
export function TimePicker({ value, onChange, label, placeholder = "Choose a time" }: { value: string; onChange: (v: string) => void; label?: string; placeholder?: string }) {
  const parsed = value ? parse(value, "HH:mm", new Date()) : null;
  const selected = parsed && isValid(parsed) ? parsed : null;
  return (
    <DatePicker
      selected={selected}
      onChange={(d: Date | null) => onChange(d && isValid(d) ? format(d, "HH:mm") : "")}
      showTimeSelect
      showTimeSelectOnly
      timeIntervals={15}
      timeCaption="Time"
      customInput={<PickerButton icon={Clock} label={label} emptyText={placeholder} text={selected ? format(selected, "h:mm aa") : undefined} onClear={() => onChange("")} />}
      popperPlacement="bottom-start"
      portalId="datepicker-portal"
      wrapperClassName="w-full"
    />
  );
}
