/**
 * Controlled adaptations of Halaska Kit's MessageThreadPattern,
 * ApprovalCardPattern and ScrollArea.
 * MIT · Copyright (c) 2026 Halaska Studio · https://ui.halaska.com
 * Full license: public/licenses/halaska-ui.txt. The kit's demo data, timers,
 * injected global theme and external fonts are omitted; Goal owns state.
 */
import type { ComponentProps, ReactNode } from "react";
import { cn } from "./cn";

// One scrollbar treatment for the transcript, pending changes and composer.
const scrollStyle = "[scrollbar-width:thin] [scrollbar-color:var(--border-light)_transparent] [&::-webkit-scrollbar]:w-1 [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-control/30 [&::-webkit-scrollbar-track]:bg-transparent";

export function ChatScrollArea({ className, ...props }: ComponentProps<"div">) {
  return <div className={cn("min-h-0 overflow-x-hidden overflow-y-auto overscroll-contain", scrollStyle, className)} {...props} />;
}

export function ChatMessage({ role, children }: { role: "user" | "assistant"; children: ReactNode }) {
  return role === "user"
    ? <div className="coach-message flex justify-end"><div className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-sm border border-light bg-subtle px-3 py-2 text-body text-primary">{children}</div></div>
    : <div className="coach-message flex min-w-0 flex-col items-start gap-1.5 text-body text-primary">{children}</div>;
}

export function ApprovalCard({ label, title, subtitle, count, children, footer, error }: {
  label: string; title: string; subtitle?: string; count: string;
  children: ReactNode; footer?: ReactNode; error?: string;
}) {
  return <section aria-label={label} className="coach-approval overflow-hidden rounded-lg border border-light bg-content">
    <header className="flex items-center justify-between gap-2 bg-subtle px-2.5 py-1.5">
      <div className="min-w-0 flex items-baseline gap-1.5 truncate">
        <p className="text-[11.5px] font-medium text-primary">{title}</p>
        {subtitle && <p className="truncate text-[11px] text-secondary">{subtitle}</p>}
      </div>
      <span className="shrink-0 rounded-full border border-light bg-content px-1.5 py-0.5 text-[11px] leading-none text-secondary">{count}</span>
    </header>
    <div className="divide-y divide-light">{children}</div>
    {footer && <div className="flex flex-wrap justify-end gap-1.5 border-t border-light px-2.5 py-1.5">{footer}</div>}
    {error && <p role="alert" className="border-t border-light px-2.5 py-1.5 text-caption text-danger">{error}</p>}
  </section>;
}
