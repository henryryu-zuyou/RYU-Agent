import { NextRequest, NextResponse } from "next/server";
import { callParkingScript } from "@/lib/parking-server";
import { TOKEN_RE, paperPdf } from "@/lib/parking-remote-server";

// 遠端簽署完成後，簽署人憑連結下載契約 PDF（完成後 30 天內，Apps Script 端檢查）
// ?paper=1：甲方已簽、乙方要簽紙本時，甲方下載只有甲方簽名的列印版
export const maxDuration = 60;

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return NextResponse.json({ ok: false, error: "連結無效" }, { status: 404 });
  const paper = req.nextUrl.searchParams.get("paper") === "1";
  const r = paper ? await paperPdf(token) : await callParkingScript({ action: "getRemotePdf", signToken: token });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error || "無法下載" }, { status: 404 });
  const bytes = Buffer.from(r.data.base64, "base64");
  return new NextResponse(bytes, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(r.data.name || "停車位租賃契約書.pdf")}`,
      "Cache-Control": "private, no-store",
    },
  });
}
