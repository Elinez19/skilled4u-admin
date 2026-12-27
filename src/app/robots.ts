import type { MetadataRoute } from "next";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://skilled4u.ng";

export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: [
          "/admin",
          "/admin/",
          "/api/",
          "/v1/",
          "/login",
          "/forgot-password",
          "/reset-password",
          "/design-system",
        ],
      },
    ],
    sitemap: `${APP_URL}/sitemap.xml`,
  };
}
