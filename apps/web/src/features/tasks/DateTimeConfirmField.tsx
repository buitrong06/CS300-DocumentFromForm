import { useEffect, useId, useRef, useState } from "react";

import "./taskScreens.css";

export interface DateTimeConfirmFieldProps {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
}

const DISPLAY = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

function splitValue(value: string): { date: string; time: string } {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(value);
  if (!match) return { date: "", time: "" };
  return { date: match[1] ?? "", time: match[2] ?? "" };
}

function formatDisplay(value: string): string {
  const { date, time } = splitValue(value);
  if (!date || !time) return "";
  const parsed = new Date(`${date}T${time}`);
  if (Number.isNaN(parsed.getTime())) return value;
  return DISPLAY.format(parsed);
}

/** Due-date control that commits only after the user clicks Xác nhận. */
export function DateTimeConfirmField({ id, label, value, onChange }: DateTimeConfirmFieldProps) {
  const dialogId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [draftDate, setDraftDate] = useState("");
  const [draftTime, setDraftTime] = useState("");

  const openPicker = () => {
    const parts = splitValue(value);
    setDraftDate(parts.date);
    setDraftTime(parts.time || "23:59");
    setOpen(true);
  };

  const closePicker = () => setOpen(false);

  const confirm = () => {
    if (!draftDate) {
      onChange("");
      setOpen(false);
      return;
    }
    onChange(`${draftDate}T${draftTime || "23:59"}`);
    setOpen(false);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
      }
    };
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onPointer);
    };
  }, [open]);

  const display = formatDisplay(value);

  return (
    <div className="tsk-datetime" ref={rootRef}>
      <input type="hidden" id={id} value={value} readOnly />
      <button
        type="button"
        id={`${id}-trigger`}
        className="app-input tsk-datetime-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? dialogId : undefined}
        aria-label={label}
        onClick={() => (open ? closePicker() : openPicker())}
      >
        {display || "Chọn ngày giờ"}
      </button>
      {open && (
        <div className="tsk-datetime-popover" id={dialogId} role="dialog" aria-label={label}>
          <label className="tsk-datetime-field">
            <span>Ngày</span>
            <input
              id={`${id}-date`}
              className="app-input"
              type="date"
              value={draftDate}
              onChange={(event) => setDraftDate(event.target.value)}
            />
          </label>
          <label className="tsk-datetime-field">
            <span>Giờ</span>
            <input
              id={`${id}-time`}
              className="app-input"
              type="time"
              value={draftTime}
              onChange={(event) => setDraftTime(event.target.value)}
            />
          </label>
          <div className="tsk-datetime-actions">
            <button
              type="button"
              className="app-btn app-btn-ghost app-btn-sm"
              onClick={() => {
                onChange("");
                setOpen(false);
              }}
            >
              Xóa
            </button>
            <button type="button" className="app-btn app-btn-secondary app-btn-sm" onClick={closePicker}>
              Hủy
            </button>
            <button type="button" className="app-btn app-btn-primary app-btn-sm" onClick={confirm}>
              Xác nhận
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
