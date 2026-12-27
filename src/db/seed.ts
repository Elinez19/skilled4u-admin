import * as dotenv from "dotenv";
dotenv.config({ path: ".env.local" });
dotenv.config();

import { eq } from "drizzle-orm";

async function ensureAuthUser({
  name,
  email,
  password,
  phone,
  role,
  city,
  onboardingStatus,
  onboardingStep,
  accountStatus,
  adminRoleTitle,
  adminPermissions,
  adminScope,
}: {
  name: string;
  email: string;
  password: string;
  phone: string;
  role: "admin" | "client" | "artisan";
  city: string;
  onboardingStatus: string;
  onboardingStep: number;
  accountStatus: string;
  adminRoleTitle?: string;
  adminPermissions?: string;
  adminScope?: "super_admin" | "kyc_moderator" | "dispatch_support";
}): Promise<string> {
  const { db } = await import("./index");
  const { user: userTable } = await import("./schema");
  const { auth } = await import("../lib/auth");
  const normalizedEmail = email.trim().toLowerCase();
  const [existing] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.email, normalizedEmail))
    .limit(1);

  if (existing) {
    await db
      .update(userTable)
      .set({
        name,
        phone,
        role,
        city,
        address: city,
        emailVerified: true,
        onboardingStatus,
        onboardingStep,
        accountStatus,
        adminRoleTitle: adminRoleTitle || null,
        adminPermissions: adminPermissions || null,
        adminScope: adminScope || null,
        updatedAt: new Date(),
      })
      .where(eq(userTable.id, existing.id));
    return existing.id;
  }

  const signUpRes = await auth.api.signUpEmail({
    body: {
      name,
      email: normalizedEmail,
      password,
      phone,
      city,
      address: city,
      onboardingStatus,
      onboardingStep,
      accountStatus,
      adminRoleTitle,
      adminPermissions,
    },
  });

  const userId = signUpRes.user.id;
  await db
    .update(userTable)
    .set({
      role,
      phone,
      city,
      address: city,
      emailVerified: true,
      onboardingStatus,
      onboardingStep,
      accountStatus,
      adminRoleTitle: adminRoleTitle || null,
      adminPermissions: adminPermissions || null,
      adminScope: adminScope || null,
      updatedAt: new Date(),
    })
    .where(eq(userTable.id, userId));

  return userId;
}

async function seed() {
  const { db } = await import("./index");
  const {
    categories,
    artisans,
    disputes,
    platformSettings,
    supportTickets,
  } = await import("./schema");
  const { DEFAULT_PLATFORM_SETTINGS } = await import("../lib/settings-service");
  const { decryptNin, prepareNinStorage } = await import("../lib/kyc-crypto");

  console.log("Seeding Neon PostgreSQL database for Skilled4U (Users, Admins, Customers & Artisans)...");

  // 1. Seed Categories
  await db
    .insert(categories)
    .values([
      {
        id: "cat_ac_refrig",
        title: "A.C / Refrigeration Services",
        slug: "ac-refrigeration",
        iconName: "air-conditioner",
        iconFamily: "MaterialCommunityIcons",
        description:
          "Complete split-unit A.C installation, gas refilling, freezer and cold room servicing.",
        subServices: [
          "A.C Gas Filling / Servicing",
          "A.C Repair or Installation",
          "Refrigerator Repair",
          "Freezer Repair",
          "Water Dispenser",
          "Cold Room Servicing",
        ],
        basePrice: 14000,
        isPopular: true,
        isActive: true,
      },
      {
        id: "cat_carpentry",
        title: "Carpentry / Interior Services",
        slug: "carpentry-interior",
        iconName: "hammer-wrench",
        iconFamily: "MaterialCommunityIcons",
        description:
          "Custom cabinetry, doors, roofing, wood flooring, TV mounting, and home fittings.",
        subServices: [
          "Windows and Doors",
          "Cabinetry",
          "Furniture",
          "Roofing",
          "Window Blinds Install / Repair",
          "TV Mounting / Install",
        ],
        basePrice: 20000,
        isPopular: true,
        isActive: true,
      },
      {
        id: "cat_plumbing",
        title: "Plumbing Services",
        slug: "plumbing-services",
        iconName: "pipe-leak",
        iconFamily: "MaterialCommunityIcons",
        description:
          "Emergency leak repair, pipe installation, pumping machine, toilet repairs, and water treatment.",
        subServices: [
          "Plumbing Repair/Install",
          "Drain / Leaks Fixing",
          "Pumping Machine",
          "Toilet Repairs",
          "Water Treatment / Tank Washing",
        ],
        basePrice: 15000,
        isPopular: true,
        isActive: true,
      },
    ])
    .onConflictDoNothing();

  // 2. Seed Web Administrators
  const adminSeeds: Array<{
    name: string;
    email: string;
    phone: string;
    city: string;
    accountStatus: string;
    adminRoleTitle: string;
    adminPermissions: string;
    adminScope: "super_admin" | "kyc_moderator" | "dispatch_support";
  }> = [
    {
      name: "Elijah Admin",
      email: "admin@skilled4u.ng",
      phone: "+234 800 754 5533",
      city: "Abuja (Maitama)",
      accountStatus: "verified",
      adminRoleTitle: "Super Administrator",
      adminPermissions:
        "Full access: Users, Bookings, Financials, Disputes & Settings",
      adminScope: "super_admin",
    },
    {
      name: "Elijah Ndenwa",
      email: "elijahndenwa88@gmail.com",
      phone: "+234 800 754 5534",
      city: "Abuja (Maitama)",
      accountStatus: "verified",
      adminRoleTitle: "Super Administrator",
      adminPermissions:
        "Full access: Users, Bookings, Financials, Disputes & Settings",
      adminScope: "super_admin",
    },
    {
      name: "Funke Oladipo",
      email: "trust@skilled4u.ng",
      phone: "+234 809 112 4401",
      city: "Lagos (Victoria Island)",
      accountStatus: "verified",
      adminRoleTitle: "KYC & Dispute Moderator",
      adminPermissions:
        "Artisan identity verification, dispute claims & review moderation",
      adminScope: "kyc_moderator",
    },
    {
      name: "Sadiq Abdullahi",
      email: "dispatch@skilled4u.ng",
      phone: "+234 803 882 1904",
      city: "Abuja (Wuse II)",
      accountStatus: "active",
      adminRoleTitle: "Dispatch & Support Lead",
      adminPermissions:
        "Live booking dispatch, schedule updates & customer helpdesk",
      adminScope: "dispatch_support",
    },
  ];

  for (const adm of adminSeeds) {
    await ensureAuthUser({
      ...adm,
      password: "Admin@2026",
      role: "admin",
      onboardingStatus: "completed",
      onboardingStep: 5,
    });
  }

  // 3. Seed Mobile App Customers (`role: "client"`)
  const customerSeeds = [
    {
      name: "Amina Bello",
      email: "amina.bello@gmail.com",
      phone: "+234 809 332 1104",
      city: "Abuja (Wuse II)",
      accountStatus: "active",
      onboardingStatus: "completed",
      onboardingStep: 3,
    },
    {
      name: "Toluwalase Adeyemi",
      email: "tolu.adeyemi@gmail.com",
      phone: "+234 803 741 9920",
      city: "Lagos (Lekki Phase 1)",
      accountStatus: "active",
      onboardingStatus: "completed",
      onboardingStep: 3,
    },
    {
      name: "Chidinma Nwosu",
      email: "chidinma.nwosu@yahoo.com",
      phone: "+234 812 509 4418",
      city: "Abuja (Maitama)",
      accountStatus: "active",
      onboardingStatus: "completed",
      onboardingStep: 3,
    },
    {
      name: "Ibrahim Danjuma",
      email: "ibrahim.danjuma@outlook.com",
      phone: "+234 805 612 8830",
      city: "Abuja (Gwarinpa)",
      accountStatus: "pending",
      onboardingStatus: "in_progress",
      onboardingStep: 2,
    },
  ];

  for (const cust of customerSeeds) {
    await ensureAuthUser({
      ...cust,
      password: "Customer@2026",
      role: "client",
    });
  }

  // 4. Ensure initial Artisan row exists & link all Artisans in NeonDB to Better Auth `user` accounts
  await db
    .insert(artisans)
    .values([
      {
        id: "emeka-okafor",
        name: "Emeka Okafor",
        email: "emeka.okafor@skilled4u.ng",
        phone: "+234 803 451 8920",
        trade: "Plumber",
        categoryId: "cat_plumbing",
        serviceKey: "plumbing",
        profileImage: "https://randomuser.me/api/portraits/men/32.jpg",
        hourlyRate: "₦15,000",
        hourlyRateNumeric: 15000,
        about:
          "Professional plumber with 8+ years of experience in residential and commercial plumbing.",
        skills: ["Leak Repair", "Pipe Installation", "Drain Cleaning", "Water Heater"],
        rating: 4.8,
        reviewsCount: 124,
        completedJobs: 189,
        distance: "2.3 km",
        city: "Lagos",
        address: "Admiralty Way, Lekki Phase 1",
        isOnline: true,
        kycStatus: "verified",
      },
    ])
    .onConflictDoNothing();

  const allArtisans = await db.select().from(artisans);
  for (let idx = 0; idx < allArtisans.length; idx++) {
    const art = allArtisans[idx];
    const isVerified = art.kycStatus === "verified";
    const linkedUserId = await ensureAuthUser({
      name: art.name,
      email: art.email,
      password: process.env.SEED_ARTISAN_PASSWORD || "Artisan@2026",
      phone: art.phone,
      role: "artisan",
      city: art.city,
      onboardingStatus: isVerified ? "completed" : "pending_kyc",
      onboardingStep: isVerified ? 5 : 4,
      accountStatus: isVerified ? "verified" : "pending",
    });

    const uniqueSeedNin = String(48192038400 + idx).padStart(11, "0");
    const rawNin =
      decryptNin(art.ninEncrypted) ||
      (art.ninNumber && /^\d{11}$/.test(art.ninNumber)
        ? art.ninNumber
        : uniqueSeedNin);
    const ninPrepared = prepareNinStorage(rawNin);

    await db
      .update(artisans)
      .set({
        userId: linkedUserId,
        ninNumber: ninPrepared.ninMasked,
        ninEncrypted: ninPrepared.ninEncrypted,
        ninHash: ninPrepared.ninHash,
        kycSelfieUrl:
          art.kycSelfieUrl || "https://randomuser.me/api/portraits/men/32.jpg",
        kycIdDocumentUrl:
          art.kycIdDocumentUrl ||
          "https://skilled4u.ng/images/landing/audience-artisan.svg",
        kycIdType: art.kycIdType || "nin_slip",
        bankName: art.bankName || "Access Bank",
        bankAccountNumber: art.bankAccountNumber || "0148291042",
        bankAccountName: art.bankAccountName || art.name,
      })
      .where(eq(artisans.id, art.id));
  }

  // 5. Seed default Platform Settings, Support Tickets & Disputes (idempotent)
  await db
    .insert(platformSettings)
    .values(DEFAULT_PLATFORM_SETTINGS)
    .onConflictDoNothing({ target: platformSettings.keyCode });

  await db
    .insert(supportTickets)
    .values([
      {
        id: "tkt_seed_1",
        ticketCode: "SUP-4102",
        requesterName: "Emeka Okafor",
        requesterRole: "Artisan Pro",
        subject: "Update NUBAN Settlement Bank Account to Zenith Bank",
        city: "Lagos",
        priority: "High",
        status: "pending",
      },
      {
        id: "tkt_seed_2",
        ticketCode: "SUP-4098",
        requesterName: "Amina Bello",
        requesterRole: "Client",
        subject: "Reschedule A.C Gas Refill Dispatch Window in Wuse II",
        city: "Abuja",
        priority: "Normal",
        status: "in_progress",
      },
      {
        id: "tkt_seed_3",
        ticketCode: "SUP-4085",
        requesterName: "Toluwalase Adeyemi",
        requesterRole: "Client",
        subject:
          "Payment Receipt & Escrow Release Confirmation for Booking #S4U-8710",
        city: "Lagos",
        priority: "Normal",
        status: "completed",
      },
    ])
    .onConflictDoNothing({ target: supportTickets.ticketCode });

  await db
    .insert(disputes)
    .values([
      {
        id: "dsp_seed_1",
        caseCode: "DSP-9041",
        bookingCode: "S4U-8821",
        clientName: "Chidinma Nwosu",
        artisanName: "Emeka Okafor",
        serviceTitle: "Pumping Machine & Tank Valve Replacement",
        escrowAmount: 28000,
        reason: "Secondary pressure valve requires follow-up calibration.",
        status: "disputed",
      },
      {
        id: "dsp_seed_2",
        caseCode: "DSP-9038",
        bookingCode: "S4U-8794",
        clientName: "Ibrahim Danjuma",
        artisanName: "Musa Abdullahi",
        serviceTitle: "Split A.C Compressor & Gas Refill",
        escrowAmount: 35000,
        reason: "Client requested cooling inspection before 90% release.",
        status: "held",
      },
      {
        id: "dsp_seed_3",
        caseCode: "DSP-9019",
        bookingCode: "S4U-8710",
        clientName: "Toluwalase Adeyemi",
        artisanName: "Segun Adebayo",
        serviceTitle: "Custom Wardrobe & Door Hinge Alignment",
        escrowAmount: 42000,
        reason: "Resolved after on-site carpentry touch-up sign-off.",
        status: "resolved",
      },
    ])
    .onConflictDoNothing({ target: disputes.caseCode });

  console.log("Seed completed successfully! All Admins, Customers, Artisans, Settings, Tickets & Disputes are stored in NeonDB.");
}

if (
  process.env.NODE_ENV === "production" &&
  process.env.ALLOW_PROD_SEED !== "true"
) {
  console.error(
    "Refusing to run db:seed in production. Set ALLOW_PROD_SEED=true to override."
  );
  process.exit(1);
}

seed().catch((err) => {
  console.error("Seed error:", err);
  process.exit(1);
});
