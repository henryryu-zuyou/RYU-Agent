import type { Metadata } from "next";

// 公開簽署頁：不讓搜尋引擎收錄、不帶來源網址給外部連結
export const metadata: Metadata = {
  title: "停車位租賃契約線上簽署",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SignLayout({ children }: { children: React.ReactNode }) {
  return children;
}
