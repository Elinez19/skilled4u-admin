export function getIosAppUrl(fallback = "#app-showcase"): string {
  const configured = process.env.NEXT_PUBLIC_IOS_APP_URL?.trim();
  return configured || fallback;
}

export function getAndroidAppUrl(fallback = "#app-showcase"): string {
  const configured = process.env.NEXT_PUBLIC_ANDROID_APP_URL?.trim();
  return configured || fallback;
}
