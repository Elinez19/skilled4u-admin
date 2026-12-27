import type { MetadataRoute } from "next";
import { landingContent } from "@/content/landing";

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || "https://skilled4u.ng";

export default function sitemap(): MetadataRoute.Sitemap {
  const staticRoutes: MetadataRoute.Sitemap = [
    { url: `${APP_URL}/`, changeFrequency: "weekly", priority: 1.0 },
    { url: `${APP_URL}/artisans`, changeFrequency: "weekly", priority: 0.9 },
    { url: `${APP_URL}/blog`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${APP_URL}/faqs`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${APP_URL}/terms`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${APP_URL}/privacy`, changeFrequency: "monthly", priority: 0.5 },
  ];

  const blogRoutes: MetadataRoute.Sitemap = landingContent.blogPage.items.map(
    (item) => ({
      url: `${APP_URL}/blog/${item.slug}`,
      changeFrequency: "monthly",
      priority: 0.7,
    })
  );

  return [...staticRoutes, ...blogRoutes];
}
