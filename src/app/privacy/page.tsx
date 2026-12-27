import * as React from "react";
import type { Metadata } from "next";
import {
  LandingFooter,
  LandingNavbar,
} from "@/components/landing/composites/navigation";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { SectionSlab } from "@/components/landing/ui/section-slab";

export const metadata: Metadata = {
  title: "Privacy Policy — Skilled4U Nigeria",
  description:
    "How Skilled4U collects, encrypts, protects, and manages personal, KYC, and payment data under Nigeria Data Protection standards.",
};

const PRIVACY_SECTIONS = [
  {
    title: "1. Information We Collect",
    body: "We collect account details (name, email, phone number, city/service address), booking history, and—for Artisan Pros—KYC verification records including 11-digit National Identification Numbers (NIN), government ID documents, live verification selfies, and 10-digit NUBAN bank settlement details.",
  },
  {
    title: "2. How We Protect Sensitive KYC Data",
    body: "Skilled4U applies defense-in-depth encryption to identity records. Artisan NIN values are encrypted at rest using AES-256-GCM with per-record initialization vectors and masked in admin interfaces (showing only the last 4 digits to non-KYC reviewers). Duplicate identity detection uses keyed HMAC-SHA256 blind indexes rather than storing plaintext NINs.",
  },
  {
    title: "3. Payments, Escrow & Third-Party Processors",
    body: "Payment checkouts and artisan bank settlements are processed via Bachs.io; transactional emails and OTP codes are delivered via Resend; and authentication/session logs are stored securely in Neon PostgreSQL. Skilled4U does not sell personal data to third-party advertisers.",
  },
  {
    title: "4. Security, Access Control & Audit Logging",
    body: "Administrative access requires multi-factor email OTP verification, role-scoped permissions, and automated session expiration. All sensitive admin actions—including KYC reviews, user suspensions, password resets, and escrow adjustments—are recorded in tamper-evident audit logs.",
  },
  {
    title: "5. Your Rights Under the Nigeria Data Protection Act (NDPA)",
    body: "You may request access to your personal data, correction of inaccurate profile fields, revocation of active sessions, or deletion of your account (subject to statutory financial and escrow audit retention requirements) by contacting our Data Protection Desk at support@skilled4u.ng.",
  },
];

export default function PrivacyPolicyPage() {
  return (
    <div className="min-h-screen flex flex-col bg-surface-pearl text-ink-primary overflow-x-hidden">
      <LandingNavbar />

      <main className="flex-1 space-y-2 sm:space-y-4">
        <SectionSlab tone="ink">
          <div className="mx-auto max-w-3xl text-center">
            <PillBadge tone="sky" icon="shield">
              NDPA Compliant · AES-256-GCM Protected
            </PillBadge>
            <h1 className="mt-5 font-display text-4xl sm:text-6xl font-extrabold tracking-tight text-ink-on-blue">
              Privacy Policy
            </h1>
            <p className="mt-4 text-base sm:text-lg font-medium text-ink-on-blue-muted">
              Effective December 2026 · Skilled4U Technologies Nigeria Ltd.
            </p>
          </div>
        </SectionSlab>

        <SectionSlab tone="pearl">
          <div className="mx-auto max-w-4xl space-y-5">
            {PRIVACY_SECTIONS.map((section) => (
              <article
                key={section.title}
                className="surface-gloss-card p-6 sm:p-8 space-y-2.5"
              >
                <h2 className="font-display text-xl sm:text-2xl font-extrabold text-brand-950">
                  {section.title}
                </h2>
                <p className="text-sm sm:text-base leading-relaxed text-ink-secondary font-medium">
                  {section.body}
                </p>
              </article>
            ))}
          </div>
        </SectionSlab>
      </main>

      <LandingFooter />
    </div>
  );
}
