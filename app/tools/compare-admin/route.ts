import { readFileSync } from "node:fs";
import path from "node:path";
import { NextResponse } from "next/server";

// /tools/compare-admin：代管 vs 包租收益試算「後台」（調參數、產生屋主連結）。
// 由 middleware 保護（需登入）。刻意不放 public/（public 實體路徑擋不住）。
// 內容來源：content/compare-admin.html（next.config.ts 的 outputFileTracingIncludes 會把它打包進部署）
// 屋主前台是公開的 /landlord/compare（public/landlord-compare.html）。
export function GET() {
  const html = readFileSync(
    path.join(process.cwd(), "content", "compare-admin.html"),
    "utf-8",
  );
  return new NextResponse(html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
    },
  });
}
