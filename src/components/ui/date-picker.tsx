"use client";

import { useState } from "react";
import { CalendarDays, Clock, ChevronLeft, ChevronRight } from "lucide-react";
import { Popover } from "radix-ui";

import { cn } from "@/lib/utils";
import { Tooltip } from "@/components/ui/tooltip";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

type PickerProps = {
  id?: string;
  value: string | null;
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
  placeholder?: string;
  "aria-label"?: string;
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function parseDate(value: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1, day: Number(match[3]) };
}

function parseMonth(value: string | null) {
  const match = value?.match(/^(\d{4})-(\d{2})/);
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]) - 1 };
}

/** Build YYYY-MM-DD for a picked month, keeping the existing day (clamped) so editing the month never discards a day set elsewhere. */
function monthValue(year: number, month: number, existing: string | null) {
  const day = parseDate(existing)?.day ?? 1;
  const lastDay = new Date(year, month + 1, 0).getDate();
  return `${year}-${pad(month + 1)}-${pad(Math.min(day, lastDay))}`;
}

function dateLabel(value: string | null) {
  const parsed = parseDate(value);
  if (!parsed) return "";
  return `${MONTHS[parsed.month]} ${parsed.day}, ${parsed.year}`;
}

function PickerTrigger({
  id,
  label,
  placeholder,
  disabled,
  className,
  ariaLabel,
  inline = false,
  icon: Icon = CalendarDays,
  ...triggerProps
}: {
  id?: string;
  label: string;
  placeholder: string;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
  inline?: boolean;
  icon?: typeof CalendarDays;
} & Omit<React.ComponentProps<"button">, "id" | "disabled" | "className" | "aria-label">) {
  return (
    <button
      id={id}
      type="button"
      aria-label={ariaLabel}
      disabled={disabled}
      {...triggerProps}
      className={cn(
        "group/date flex h-8 w-full items-center justify-between gap-2 rounded-lg border border-input bg-transparent px-2.5 text-left text-sm outline-none transition-colors hover:bg-muted/50 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-input/30",
        inline && "h-auto w-auto rounded border-0 bg-transparent px-0.5 py-0 font-[inherit] text-inherit italic hover:bg-black/5 focus-visible:border-transparent focus-visible:ring-0 dark:bg-transparent dark:hover:bg-white/5",
        className,
      )}
    >
      <span className={cn(inline ? "whitespace-nowrap" : "truncate", !label && "text-muted-foreground")}>{label || placeholder}</span>
      {!inline && <Icon className="size-3.5 shrink-0 text-muted-foreground" />}
    </button>
  );
}

function PickerPanel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <Popover.Portal>
      <Popover.Content
        align="start"
        sideOffset={6}
        collisionPadding={12}
        className={cn("z-[100] rounded-lg border border-border bg-popover p-3 text-popover-foreground shadow-lg outline-none", className)}
      >
        {children}
      </Popover.Content>
    </Popover.Portal>
  );
}

export function DatePicker({ id, value, onChange, disabled, className, placeholder = "Select date", displayValue, inline = false, "aria-label": ariaLabel }: PickerProps & { displayValue?: string; inline?: boolean }) {
  const selected = parseDate(value);
  const today = new Date();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState(() => ({
    year: selected?.year ?? today.getFullYear(),
    month: selected?.month ?? today.getMonth(),
  }));

  const changeOpen = (next: boolean) => {
    if (next && selected) setView({ year: selected.year, month: selected.month });
    setOpen(next);
  };
  const moveMonth = (amount: number) => {
    const next = new Date(view.year, view.month + amount, 1);
    setView({ year: next.getFullYear(), month: next.getMonth() });
  };
  const firstWeekday = new Date(view.year, view.month, 1).getDay();
  const dayCount = new Date(view.year, view.month + 1, 0).getDate();
  // Always render 6 weeks so the panel height never changes between months.
  const cells: (number | null)[] = [...Array<null>(firstWeekday).fill(null), ...Array.from({ length: dayCount }, (_, index) => index + 1)];
  while (cells.length < 42) cells.push(null);
  const isCurrentMonth = view.year === today.getFullYear() && view.month === today.getMonth();

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild>
        <PickerTrigger id={id} label={displayValue ?? dateLabel(value)} placeholder={placeholder} disabled={disabled} className={className} ariaLabel={ariaLabel} inline={inline} />
      </Popover.Trigger>
      <PickerPanel className="w-[19rem]">
        <div className="mb-3 flex items-center justify-between">
          <Tooltip label="Previous month">
            <button type="button" onClick={() => moveMonth(-1)} aria-label="Previous month" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronLeft className="size-4" />
            </button>
          </Tooltip>
          <div className="text-sm font-medium">{MONTHS[view.month]} {view.year}</div>
          <Tooltip label="Next month">
            <button type="button" onClick={() => moveMonth(1)} aria-label="Next month" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <ChevronRight className="size-4" />
            </button>
          </Tooltip>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] text-muted-foreground">
          {WEEKDAYS.map((weekday) => <span key={weekday} className="pb-1.5">{weekday}</span>)}
          {cells.map((day, index) => day === null ? <span key={`empty-${index}`} className="size-8" /> : (
            <button
              key={day}
              type="button"
              aria-label={`${MONTHS[view.month]} ${day}, ${view.year}`}
              aria-pressed={selected?.year === view.year && selected.month === view.month && selected.day === day}
              onClick={() => {
                onChange(`${view.year}-${pad(view.month + 1)}-${pad(day)}`);
                setOpen(false);
              }}
              className={cn(
                "mx-auto grid size-8 place-items-center rounded-md text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected?.year === view.year && selected.month === view.month && selected.day === day && "bg-primary text-primary-foreground hover:bg-primary",
                isCurrentMonth && day === today.getDate() && !(selected?.year === view.year && selected.month === view.month && selected.day === day) && "font-semibold text-primary",
              )}
            >
              {day}
            </button>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between border-t pt-2 text-xs">
          <button type="button" className="rounded px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => { onChange(""); setOpen(false); }}>Clear</button>
          <button type="button" className="rounded px-1.5 py-1 font-medium text-primary hover:bg-muted" onClick={() => {
            onChange(`${today.getFullYear()}-${pad(today.getMonth() + 1)}-${pad(today.getDate())}`);
            setOpen(false);
          }}>Today</button>
        </div>
      </PickerPanel>
    </Popover.Root>
  );
}

export function MonthPicker({
  id,
  value,
  onChange,
  disabled,
  className,
  placeholder = "Select month",
  displayValue,
  inline = false,
  "aria-label": ariaLabel,
}: PickerProps & { displayValue?: string; inline?: boolean }) {
  const selected = parseMonth(value);
  const currentYear = new Date().getFullYear();
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState(selected?.year ?? currentYear);
  const changeOpen = (next: boolean) => {
    if (next && selected) setYear(selected.year);
    setOpen(next);
  };

  return (
    <Popover.Root open={open} onOpenChange={changeOpen}>
      <Popover.Trigger asChild>
        <PickerTrigger id={id} label={displayValue ?? (selected ? `${MONTHS[selected.month]} ${selected.year}` : "")} placeholder={placeholder} disabled={disabled} className={className} ariaLabel={ariaLabel} inline={inline} />
      </Popover.Trigger>
      <PickerPanel className="w-72">
        <div className="mb-3 flex items-center justify-between">
          <Tooltip label="Previous year">
            <button type="button" onClick={() => setYear((value) => value - 1)} aria-label="Previous year" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronLeft className="size-4" /></button>
          </Tooltip>
          <span className="text-sm font-medium">{year}</span>
          <Tooltip label="Next year">
            <button type="button" onClick={() => setYear((value) => value + 1)} aria-label="Next year" className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight className="size-4" /></button>
          </Tooltip>
        </div>
        <div className="grid grid-cols-3 gap-1">
          {MONTHS.map((month, monthIndex) => (
            <button
              key={month}
              type="button"
              aria-pressed={selected?.year === year && selected.month === monthIndex}
              onClick={() => {
                onChange(monthValue(year, monthIndex, value));
                setOpen(false);
              }}
              className={cn(
                "h-9 rounded-md text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected?.year === year && selected.month === monthIndex && "bg-primary text-primary-foreground hover:bg-primary",
              )}
            >{month}</button>
          ))}
        </div>
        <div className="mt-2 flex items-center justify-between border-t pt-2 text-xs">
          <button type="button" className="rounded px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground" onClick={() => { onChange(""); setOpen(false); }}>Clear</button>
          <button type="button" className="rounded px-1.5 py-1 font-medium text-primary hover:bg-muted" onClick={() => {
            const now = new Date();
            onChange(monthValue(now.getFullYear(), now.getMonth(), value));
            setOpen(false);
          }}>This month</button>
        </div>
      </PickerPanel>
    </Popover.Root>
  );
}

export function TimePicker({ value, onChange, disabled, className, "aria-label": ariaLabel = "Time" }: PickerProps) {
  const [open, setOpen] = useState(false);
  const [hours = "09", minutes = "00"] = (value || "09:00").split(":");
  const hour = Number(hours);
  const period = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  const select = (nextHour: number, nextMinute: string) => onChange(`${pad(nextHour)}:${nextMinute}`);
  const columns = [
    { label: "Hour", options: Array.from({ length: 12 }, (_, i) => pad(i + 1)), selected: pad(displayHour), change: (option: string) => select(Number(option) % 12 + (period === "PM" ? 12 : 0), minutes) },
    { label: "Minute", options: Array.from({ length: 60 }, (_, i) => pad(i)), selected: minutes, change: (option: string) => select(hour, option) },
    { label: "Period", options: ["AM", "PM"], selected: period, change: (option: string) => select(hour % 12 + (option === "PM" ? 12 : 0), minutes) },
  ];

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <PickerTrigger label={value ? `${displayHour}:${minutes} ${period}` : ""} placeholder="Select time" disabled={disabled} className={className} ariaLabel={ariaLabel} icon={Clock} />
      </Popover.Trigger>
      <PickerPanel className="w-64 max-w-[calc(100vw-1.5rem)]">
        <div className="mb-3 text-sm font-medium">Select time</div>
        <div className="grid grid-cols-3 gap-2">
          {columns.map((column) => (
            <div key={column.label} className="min-w-0">
              <div className="pb-2 text-center text-[11px] text-muted-foreground">{column.label}</div>
              <div role="group" aria-label={column.label} className="relative h-48 overflow-y-auto overscroll-contain space-y-1 px-1">
                {column.options.map((option) => (
                  <button
                    key={option}
                    type="button"
                    aria-label={`${column.label}: ${option}`}
                    aria-pressed={option === column.selected}
                    ref={(node) => { if (node && option === column.selected && node.parentElement) node.parentElement.scrollTop = node.offsetTop - 64; }}
                    onKeyDown={(event) => {
                      const target = event.key === "ArrowDown" ? event.currentTarget.nextElementSibling : event.key === "ArrowUp" ? event.currentTarget.previousElementSibling : null;
                      if (target instanceof HTMLButtonElement) {
                        event.preventDefault();
                        target.focus();
                      }
                    }}
                    onClick={() => column.change(option)}
                    className={cn("h-8 w-full rounded-md text-sm tabular-nums hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", option === column.selected && "bg-primary text-primary-foreground hover:bg-primary")}
                  >{option}</button>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-2 flex justify-end border-t pt-2 text-xs">
          <button type="button" className="rounded px-1.5 py-1 font-medium text-primary hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setOpen(false)}>Done</button>
        </div>
      </PickerPanel>
    </Popover.Root>
  );
}

export function DateTimePicker({ id, value, onChange, disabled, className, placeholder = "Select date", "aria-label": ariaLabel }: PickerProps) {
  const [datePart = "", timePart = ""] = value?.split("T") ?? [];
  return (
    <div className={cn("grid grid-cols-[minmax(0,1fr)_9.5rem] gap-2", className)}>
      <DatePicker
        id={id}
        value={datePart}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        onChange={(date) => onChange(date ? `${date}T${timePart || "09:00"}` : "")}
      />
      <TimePicker
        aria-label="Time"
        value={timePart}
        disabled={disabled || !datePart}
        onChange={(time) => onChange(datePart ? `${datePart}T${time}` : "")}
      />
    </div>
  );
}
