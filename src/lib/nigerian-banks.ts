export interface NigerianBankOption {
  code: string;
  name: string;
  shortName: string;
  aliases: string[];
}

/**
 * Canonical CBN/NIP Nigerian bank codes used as a reliable fallback
 * when live Bachs.io /v1/reference/banks?country=NG is unavailable,
 * and for migrating legacy artisan records that only stored `bankName`.
 */
export const FALLBACK_NIGERIAN_BANKS: NigerianBankOption[] = [
  { code: "058", name: "Guaranty Trust Bank (GTBank)", shortName: "GTBank", aliases: ["gtb", "gtbank", "guaranty trust"] },
  { code: "044", name: "Access Bank", shortName: "Access Bank", aliases: ["access", "access bank plc"] },
  { code: "057", name: "Zenith Bank", shortName: "Zenith Bank", aliases: ["zenith"] },
  { code: "011", name: "First Bank of Nigeria", shortName: "First Bank", aliases: ["firstbank", "fbn", "first bank"] },
  { code: "033", name: "United Bank for Africa (UBA)", shortName: "UBA", aliases: ["uba", "united bank for africa"] },
  { code: "999992", name: "OPay Digital Services Limited", shortName: "OPay", aliases: ["opay", "opay digital bank"] },
  { code: "50515", name: "Moniepoint Microfinance Bank", shortName: "Moniepoint", aliases: ["moniepoint", "moniepoint mfb"] },
  { code: "50211", name: "Kuda Microfinance Bank", shortName: "Kuda Bank", aliases: ["kuda", "kuda bank", "kuda mfb"] },
  { code: "999991", name: "PalmPay", shortName: "PalmPay", aliases: ["palmpay"] },
  { code: "070", name: "Fidelity Bank", shortName: "Fidelity Bank", aliases: ["fidelity"] },
  { code: "221", name: "Stanbic IBTC Bank", shortName: "Stanbic IBTC", aliases: ["stanbic", "stanbic ibtc"] },
  { code: "232", name: "Sterling Bank", shortName: "Sterling Bank", aliases: ["sterling"] },
  { code: "035", name: "Wema Bank", shortName: "Wema Bank", aliases: ["wema", "alat"] },
  { code: "076", name: "Polaris Bank", shortName: "Polaris Bank", aliases: ["polaris", "skye"] },
  { code: "214", name: "First City Monument Bank (FCMB)", shortName: "FCMB", aliases: ["fcmb"] },
  { code: "101", name: "Providus Bank", shortName: "Providus Bank", aliases: ["providus"] },
  { code: "032", name: "Union Bank of Nigeria", shortName: "Union Bank", aliases: ["union", "union bank"] },
  { code: "050", name: "Ecobank Nigeria", shortName: "Ecobank", aliases: ["ecobank"] },
  { code: "082", name: "Keystone Bank", shortName: "Keystone Bank", aliases: ["keystone"] },
  { code: "215", name: "Unity Bank", shortName: "Unity Bank", aliases: ["unity"] },
  { code: "301", name: "Jaiz Bank", shortName: "Jaiz Bank", aliases: ["jaiz"] },
  { code: "068", name: "Standard Chartered Bank", shortName: "Standard Chartered", aliases: ["standard chartered"] },
  { code: "023", name: "Citibank Nigeria", shortName: "Citibank", aliases: ["citibank"] },
  { code: "100", name: "Suntrust Bank", shortName: "Suntrust Bank", aliases: ["suntrust"] },
  { code: "102", name: "Titan Trust Bank", shortName: "Titan Trust", aliases: ["titan", "titan trust"] },
  { code: "103", name: "Globus Bank", shortName: "Globus Bank", aliases: ["globus"] },
  { code: "104", name: "Parallex Bank", shortName: "Parallex Bank", aliases: ["parallex"] },
  { code: "105", name: "PremiumTrust Bank", shortName: "PremiumTrust", aliases: ["premiumtrust"] },
  { code: "565", name: "Carbon", shortName: "Carbon", aliases: ["carbon"] },
  { code: "50746", name: "FairMoney Microfinance Bank", shortName: "FairMoney", aliases: ["fairmoney"] },
];

export function resolveFallbackBankCode(bankNameOrCode?: string | null): string | null {
  if (!bankNameOrCode) return null;
  const trimmed = bankNameOrCode.trim();
  if (!trimmed) return null;
  if (/^\d{3,6}$/.test(trimmed)) return trimmed;

  const lower = trimmed.toLowerCase();
  for (const bank of FALLBACK_NIGERIAN_BANKS) {
    if (
      bank.shortName.toLowerCase() === lower ||
      bank.name.toLowerCase() === lower ||
      bank.aliases.some((alias) => lower.includes(alias))
    ) {
      return bank.code;
    }
  }
  return null;
}
