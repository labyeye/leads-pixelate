import { cn } from "@/lib/utils";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronDown } from "lucide-react";
import { useState } from "react";

export const Label = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <label className={cn("block text-[10px] font-medium uppercase tracking-widest text-black mb-1", className)}>{children}</label>
);

export const Field = ({ label, className, ...rest }: any) => (
  <div className={cn("space-y-1", className)}>
    {label && <Label>{label}</Label>}
    <input {...rest} className="border-2 w-full px-3 py-2 text-sm bg-white" />
  </div>
);

export const Area = ({ label, className, rows = 3, ...rest }: any) => (
  <div className={cn("space-y-1", className)}>
    {label && <Label>{label}</Label>}
    <textarea rows={rows} {...rest} className="border-2 w-full px-3 py-2 text-sm resize-y bg-white" />
  </div>
);

export function Pick({ label, value, onChange, options, className, placeholder }: { label?: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; className?: string; placeholder?: string }) {
  return (
    <div className={cn("space-y-1", className)}>
      {label && <Label>{label}</Label>}
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="border-2 border-black rounded-lg nb-shadow-sm focus:ring-0 bg-white font-medium h-10">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent className="border-2 border-black rounded-lg shadow-[4px_4px_0px_#000]">
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value} className="font-medium">
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export const Chip = ({ color, children, className }: { color: string; children: React.ReactNode; className?: string }) => (
  <span className={cn("inline-flex items-center gap-1 border-2 border-black px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider text-white", className)} style={{ backgroundColor: color }}>
    {children}
  </span>
);

/** Animated dropdown section (grid-rows 0fr -> 1fr, same trick as the sidebar). */
export function Drop({ title, icon, accent = "#024BAB", right, defaultOpen = false, children }: { title: string; icon?: React.ReactNode; accent?: string; right?: React.ReactNode; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="border-2 border-black bg-white">
      <div className="flex items-center gap-2 px-3 py-2.5 cursor-pointer select-none hover:bg-black/[0.03]" onClick={() => setOpen(!open)} role="button" aria-expanded={open}>
        <span className="w-7 h-7 border-2 border-black flex items-center justify-center text-white shrink-0" style={{ backgroundColor: accent }}>
          {icon}
        </span>
        <span className="flex-1 text-sm font-medium">{title}</span>
        <span onClick={(e) => e.stopPropagation()}>{right}</span>
        <ChevronDown className={cn("w-4 h-4 transition-transform duration-200", open && "rotate-180")} />
      </div>
      <div className={cn("grid transition-[grid-template-rows] duration-300 ease-out", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
        <div className="min-h-0 overflow-hidden">
          <div className={cn("p-3 border-t-2 border-black space-y-3 transition-opacity duration-300", open ? "opacity-100" : "opacity-0")}>{children}</div>
        </div>
      </div>
    </div>
  );
}
