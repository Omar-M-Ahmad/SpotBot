import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface StatCardProps {
  label: string;
  value: string | React.ReactNode;
  sub?: string | React.ReactNode;
  icon?: LucideIcon;
  tone?: "default" | "up" | "down" | "accent";
  className?: string;
}

const toneClasses: Record<NonNullable<StatCardProps["tone"]>, string> = {
  default: "text-foreground",
  up: "text-emerald-400",
  down: "text-rose-400",
  accent: "text-primary",
};

export function StatCard({ label, value, sub, icon: Icon, tone = "default", className }: StatCardProps) {
  return (
    <div
      className={cn(
        "glass-card rounded-xl p-4 transition-transform duration-300 hover:-translate-y-0.5",
        className,
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {Icon && (
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-primary/10 text-primary">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
        )}
      </div>
      <div className={cn("num mt-2 text-xl font-bold md:text-2xl", toneClasses[tone])}>{value}</div>
      {sub && <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>}
    </div>
  );
}
