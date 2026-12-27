import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center bg-surface-pearl px-4 py-16 text-ink-primary">
      <div className="surface-gloss-card mx-auto w-full max-w-lg rounded-slab p-8 sm:p-10 text-center space-y-6 shadow-gloss-float">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-brand-200">
          <Compass className="h-8 w-8" />
        </div>
        <div className="space-y-2">
          <p className="font-display text-xs font-extrabold uppercase tracking-widest text-brand-600">
            Error 404
          </p>
          <h1 className="font-display text-3xl sm:text-4xl font-extrabold tracking-tight text-brand-950">
            Page Not Found
          </h1>
          <p className="text-sm sm:text-base text-ink-secondary leading-relaxed">
            The page you are looking for may have been moved, renamed, or no longer exists.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-pill bg-brand-600 px-5 py-2.5 text-sm font-display font-bold text-white shadow-sm hover:bg-brand-700 transition"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Home
          </Link>
          <Link
            href="/blog"
            className="inline-flex items-center gap-2 rounded-pill border border-brand-200 bg-surface-porcelain px-5 py-2.5 text-sm font-display font-bold text-brand-950 hover:bg-brand-50 transition"
          >
            Explore Blog
          </Link>
        </div>
      </div>
    </main>
  );
}
