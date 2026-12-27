import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { OffsetRing } from "@/components/brand/offset-ring";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { cn } from "@/lib/utils";

export interface AdminDataTableProps {
  title?: string;
  subtitle?: string;
  badge?: string;
  headerAction?: React.ReactNode;
  bulkActions?: React.ReactNode;
  selectedCount?: number;
  footer?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}

/**
 * Reusable Glossy 3D Admin Table Card Container
 */
export function AdminDataTable({
  title,
  subtitle,
  badge,
  headerAction,
  bulkActions,
  selectedCount = 0,
  footer,
  children,
  className,
}: AdminDataTableProps) {
  return (
    <div className={cn("surface-gloss-card overflow-hidden", className)}>
      {(title || subtitle || headerAction || badge) && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b-2 border-surface-frost bg-surface-pearl/70 px-4 sm:px-5 py-3.5 sm:py-4">
          <div className="space-y-0.5">
            <div className="flex flex-wrap items-center gap-2.5">
              {title && (
                <h2 className="font-display text-base sm:text-lg font-extrabold tracking-tight text-brand-950">
                  {title}
                </h2>
              )}
              {badge && (
                <PillBadge tone="sky" className="px-2.5 py-0.5 text-[11px]">
                  {badge}
                </PillBadge>
              )}
            </div>
            {subtitle && (
              <p className="text-xs font-medium text-ink-secondary">
                {subtitle}
              </p>
            )}
          </div>
          {headerAction && <div className="shrink-0">{headerAction}</div>}
        </div>
      )}

      {selectedCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-brand-200/90 bg-brand-50/80 px-4 sm:px-5 py-2.5 transition-all">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-2 w-2 rounded-full bg-brand-600 animate-pulse" />
            <span className="font-display text-xs font-extrabold text-brand-950">
              {selectedCount} item{selectedCount > 1 ? "s" : ""} selected
            </span>
          </div>
          {bulkActions && (
            <div className="flex flex-wrap items-center gap-2">{bulkActions}</div>
          )}
        </div>
      )}

      <div className="no-scrollbar relative w-full overflow-x-auto">{children}</div>

      {footer && (
        <div className="border-t-2 border-surface-frost bg-surface-pearl/70 px-4 sm:px-5 py-3">
          {footer}
        </div>
      )}
    </div>
  );
}

export interface AdminTablePaginationProps {
  page: number;
  totalPages: number;
  totalItems: number;
  startIndex: number;
  endIndex: number;
  onPageChange: (page: number) => void;
  itemLabel?: string;
}

/**
 * Glossy 3D Pagination Bar for AdminDataTable
 */
export function AdminTablePagination({
  page,
  totalPages,
  totalItems,
  startIndex,
  endIndex,
  onPageChange,
  itemLabel = "records",
}: AdminTablePaginationProps) {
  if (totalItems === 0) return null;

  const pages: number[] = [];
  const maxVisible = 5;
  let startPage = Math.max(1, page - Math.floor(maxVisible / 2));
  const endPage = Math.min(totalPages, startPage + maxVisible - 1);
  startPage = Math.max(1, endPage - maxVisible + 1);
  for (let p = startPage; p <= endPage; p++) {
    pages.push(p);
  }

  return (
    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
      <p className="text-xs font-semibold text-ink-secondary">
        Showing{" "}
        <span className="font-display font-extrabold text-brand-950">
          {startIndex}–{endIndex}
        </span>{" "}
        of{" "}
        <span className="font-display font-extrabold text-brand-950">
          {totalItems}
        </span>{" "}
        {itemLabel}
      </p>

      {totalPages > 1 && (
        <div
          className="flex items-center gap-1.5"
          role="navigation"
          aria-label="Table pagination"
        >
          <button
            type="button"
            onClick={() => onPageChange(page - 1)}
            disabled={page <= 1}
            aria-label="Previous page"
            className="inline-flex h-8 items-center gap-1 rounded-xl border border-brand-200 bg-gradient-to-b from-white to-brand-50/70 px-2.5 font-display text-xs font-extrabold text-brand-700 shadow-xs transition-all hover:border-brand-400 hover:bg-brand-50 hover:text-brand-950 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Prev</span>
          </button>

          {pages.map((p) => {
            const active = p === page;
            return (
              <button
                key={p}
                type="button"
                onClick={() => onPageChange(p)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex h-8 min-w-8 items-center justify-center rounded-xl px-2 font-display text-xs font-extrabold transition-all cursor-pointer",
                  active
                    ? "bg-gradient-to-b from-brand-500 via-brand-600 to-brand-700 text-ink-on-blue border border-brand-500/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_2px_6px_rgba(14,70,245,0.28)]"
                    : "border border-brand-200 bg-white text-brand-700 shadow-xs hover:border-brand-400 hover:bg-brand-50 hover:text-brand-950"
                )}
              >
                {p}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            aria-label="Next page"
            className="inline-flex h-8 items-center gap-1 rounded-xl border border-brand-200 bg-gradient-to-b from-white to-brand-50/70 px-2.5 font-display text-xs font-extrabold text-brand-700 shadow-xs transition-all hover:border-brand-400 hover:bg-brand-50 hover:text-brand-950 cursor-pointer disabled:cursor-not-allowed disabled:opacity-45"
          >
            <span className="hidden sm:inline">Next</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

export function AdminTable({
  className,
  ...props
}: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <table
      className={cn(
        "w-full caption-bottom text-left text-xs sm:text-[13px]",
        className
      )}
      {...props}
    />
  );
}

export function AdminTableHeader({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <thead
      className={cn(
        "border-b-2 border-surface-frost bg-surface-mist/85",
        className
      )}
      {...props}
    />
  );
}

export function AdminTableBody({
  className,
  ...props
}: React.HTMLAttributes<HTMLTableSectionElement>) {
  return (
    <tbody
      className={cn("divide-y divide-surface-frost", className)}
      {...props}
    />
  );
}

export interface AdminTableRowProps
  extends React.HTMLAttributes<HTMLTableRowElement> {
  isSelected?: boolean;
}

export function AdminTableRow({
  className,
  isSelected,
  ...props
}: AdminTableRowProps) {
  return (
    <tr
      className={cn(
        "transition-colors hover:bg-surface-pearl/90",
        isSelected && "bg-brand-50/70 hover:bg-brand-50/90",
        className
      )}
      {...props}
    />
  );
}

export interface AdminCheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {
  indeterminate?: boolean;
}

export const AdminCheckbox = React.forwardRef<
  HTMLInputElement,
  AdminCheckboxProps
>(({ className, indeterminate, checked, ...props }, ref) => {
  const internalRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    const el = internalRef.current;
    if (el) {
      el.indeterminate = Boolean(indeterminate);
    }
  }, [indeterminate]);

  return (
    <input
      type="checkbox"
      ref={(node) => {
        internalRef.current = node;
        if (typeof ref === "function") {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLInputElement | null>).current =
            node;
        }
      }}
      checked={checked}
      className={cn(
        "h-4 w-4 rounded border-brand-300 text-brand-600 accent-brand-600 focus:ring-2 focus:ring-brand-500/30 transition-all cursor-pointer disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    />
  );
});
AdminCheckbox.displayName = "AdminCheckbox";

export function AdminTableHead({
  className,
  ...props
}: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "h-9 px-3 sm:px-4 align-middle font-display text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-brand-800 whitespace-nowrap",
        className
      )}
      {...props}
    />
  );
}

export function AdminTableCell({
  className,
  ...props
}: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td
      className={cn(
        "px-3 sm:px-4 py-2.5 sm:py-3 align-middle text-ink-primary",
        className
      )}
      {...props}
    />
  );
}

export interface AdminEmptyStateProps {
  title: string;
  description: string;
  icon: React.ReactNode;
  action?: React.ReactNode;
}

/**
 * Reusable Tokenized Empty State with OffsetRing Emblem
 */
export function AdminEmptyState({
  title,
  description,
  icon,
  action,
}: AdminEmptyStateProps) {
  return (
    <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
      <OffsetRing size="sm" faceTone="ink">
        {icon}
      </OffsetRing>
      <h3 className="mt-4 font-display text-base sm:text-lg font-extrabold text-brand-950">
        {title}
      </h3>
      <p className="mt-1 max-w-md text-xs sm:text-sm font-medium text-ink-secondary">
        {description}
      </p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

