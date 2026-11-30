import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // /tools/compare-admin 在執行時讀 content/compare-admin.html，要明確打包進部署
  outputFileTracingIncludes: {
    "/tools/compare-admin": ["./content/compare-admin.html"],
  },

  // /daiguan 這種好記的網址，實際指向 public/ 底下的靜態頁（公開，免登入）
  // （/faq 不在這裡：它要看有沒有登入來決定顯示內容，改由 app/faq/route.ts 提供）
  async rewrites() {
    return [
      { source: "/daiguan", destination: "/daiguan-vs-shezhai.html" },
      { source: "/faq-diagrams", destination: "/landlord-faq-diagrams.html" },
      { source: "/sign-form", destination: "/landlord-sign-form.html" },
      { source: "/landlord/compare", destination: "/landlord-compare.html" },
    ];
  },
};

export default nextConfig;
