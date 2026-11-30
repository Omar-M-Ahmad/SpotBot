import { cn } from "@/lib/utils";

/** شعار SpotBot — مكعب ثلاثي الأبعاد بشرارة تداول */
export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" fill="none" className={cn("h-9 w-9", className)} aria-hidden="true">
      <defs>
        <linearGradient id="sb-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#60a5fa" />
          <stop offset="100%" stopColor="#22d3ee" />
        </linearGradient>
        <linearGradient id="sb-left" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#1d4ed8" />
          <stop offset="100%" stopColor="#1e3a8a" />
        </linearGradient>
        <linearGradient id="sb-right" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#2563eb" />
          <stop offset="100%" stopColor="#0e7490" />
        </linearGradient>
      </defs>
      {/* المكعب */}
      <path d="M24 6L42 15 24 24 6 15 24 6z" fill="url(#sb-top)" />
      <path d="M6 15v18l18 9V24L6 15z" fill="url(#sb-left)" />
      <path d="M42 15v18l-18 9V24l18-9z" fill="url(#sb-right)" />
      {/* شرارة */}
      <path
        d="M24 12l2.4 5.6L32 20l-5.6 2.4L24 28l-2.4-5.6L16 20l5.6-2.4L24 12z"
        fill="#f8fafc"
        opacity="0.92"
      />
      {/* توهج */}
      <path d="M24 6L42 15v18L24 42 6 33V15L24 6z" stroke="#3b82f6" strokeOpacity="0.5" strokeWidth="1" fill="none" />
    </svg>
  );
}

export function LogoWordmark({ className, markClassName }: { className?: string; markClassName?: string }) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <LogoMark className={markClassName} />
      <div className="leading-none">
        <span className="text-lg font-bold tracking-tight">
          <span className="text-gradient">Spot</span>
          <span className="text-foreground">Bot</span>
        </span>
        <span className="mt-1 block text-[10px] font-medium text-muted-foreground">
          محرك تداول فوري ذكي
        </span>
      </div>
    </div>
  );
}
