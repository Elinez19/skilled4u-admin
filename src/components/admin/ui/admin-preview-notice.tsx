import { Info } from "lucide-react";

export function AdminPreviewNotice({ moduleName }: { moduleName: string }) {
  return (
    <div
      role="status"
      className="mb-4 flex items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50/90 px-4 py-3 text-xs sm:text-sm text-amber-950 shadow-sm"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
      <p className="leading-relaxed">
        <strong className="font-bold">{moduleName} (Preview Mode):</strong>{" "}
        This workspace currently uses local in-memory sample data and does not persist changes to NeonDB yet.
      </p>
    </div>
  );
}
