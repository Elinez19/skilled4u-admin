import { NextResponse, connection } from "next/server";
import { listBachsNigerianBanks } from "@/lib/bachs";

/**
 * GET /api/v1/banks
 * Returns the Nigerian CBN/NIP bank directory (live from Bachs.io, cached 24h, with static fallback).
 */
export async function GET() {
  try {
    await connection();
  } catch {
    // Direct invocation outside Next.js request store
  }

  try {
    const result = await listBachsNigerianBanks();
    return NextResponse.json({
      data: result.banks,
      source: result.source,
    });
  } catch (error) {
    console.error("GET /api/v1/banks error:", error);
    return NextResponse.json(
      { error: "Failed to load Nigerian bank directory" },
      { status: 500 }
    );
  }
}
