import * as React from "react";
import type { Metadata } from "next";
import {
  LandingFooter,
  LandingNavbar,
} from "@/components/landing/composites/navigation";
import { PillBadge } from "@/components/landing/ui/pill-badge";
import { SectionSlab } from "@/components/landing/ui/section-slab";

export const metadata: Metadata = {
  title: "Terms of Service — Skilled4U Nigeria",
  description:
    "Terms governing customer bookings, artisan KYC verification, 90/10 escrow payments, and dispute resolution on Skilled4U.",
};

const TERMS_SECTIONS = [
  {
    title: "1. Marketplace Role & Eligibility",
    body: "Skilled4U Technologies Nigeria Ltd. operates an on-demand marketplace connecting customers with independent, NIN-verified tradespeople and service professionals across Abuja, Lagos, and expanding Nigerian cities. Users must be at least 18 years old and provide accurate registration details. Each email address is strictly bound to one account role (Customer, Artisan Pro, or Administrator).",
  },
  {
    title: "2. Artisan Verification & KYC Standards",
    body: "Every Artisan Pro must complete identity and settlement verification—including an 11-digit National Identification Number (NIN), live selfie match, and a valid 10-digit Nigerian Uniform Bank Account Number (NUBAN)—before going live for customer dispatch or receiving escrow payouts. Skilled4U reserves the right to suspend accounts with fraudulent, duplicate, or unverified KYC records.",
  },
  {
    title: "3. Bookings, Pricing & 90/10 Escrow Protection",
    body: "Customers pay agreed booking amounts upfront into Skilled4U Escrow processed via our licensed payment partner (Bachs.io). Funds remain safely held in escrow until the job is completed and signed off. Upon release, 90% of the agreed job amount is settled to the artisan's verified NUBAN bank account, and 10% is retained as the Skilled4U platform service fee.",
  },
  {
    title: "4. 48-Hour Dispute & Arbitration Window",
    body: "If a service does not match the agreed scope or quality standard, customers may raise a dispute within 48 hours of job completion. During active arbitration, escrowed funds remain frozen while Skilled4U Trust & Safety reviews booking logs, chat/evidence records, and inspection notes to issue a fair resolution, rework directive, or refund.",
  },
  {
    title: "5. Cancellations & Conduct",
    body: "Bookings cancelled prior to artisan dispatch qualify for a full refund of escrowed funds. Off-platform solicitation designed to bypass escrow protection voids Skilled4U's workmanship guarantee and may result in permanent account suspension for either party.",
  },
  {
    title: "6. Limitation of Liability & Contact",
    body: "While Skilled4U rigorously vets artisans and secures payments through escrow, artisans operate as independent service providers responsible for their own workmanship and regulatory permits. For support, formal notices, or legal inquiries, contact support@skilled4u.ng.",
  },
];

export default function TermsOfServicePage() {
  return (
    <div className="min-h-screen flex flex-col bg-surface-pearl text-ink-primary overflow-x-hidden">
      <LandingNavbar />

      <main className="flex-1 space-y-2 sm:space-y-4">
        <SectionSlab tone="ink">
          <div className="mx-auto max-w-3xl text-center">
            <PillBadge tone="sky" icon="shield">
              Legal & Marketplace Governance
            </PillBadge>
            <h1 className="mt-5 font-display text-4xl sm:text-6xl font-extrabold tracking-tight text-ink-on-blue">
              Terms of Service
            </h1>
            <p className="mt-4 text-base sm:text-lg font-medium text-ink-on-blue-muted">
              Effective December 2026 · Skilled4U Technologies Nigeria Ltd.
            </p>
          </div>
        </SectionSlab>

        <SectionSlab tone="pearl">
          <div className="mx-auto max-w-4xl space-y-5">
            {TERMS_SECTIONS.map((section) => (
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
