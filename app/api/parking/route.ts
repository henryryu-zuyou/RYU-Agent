import { NextRequest, NextResponse } from "next/server";
import { callParkingScript } from "@/lib/parking-server";

// 車位出租紀錄：my-portal ↔ Apps Script「車位出租紀錄-後端」（資料存在試算表「車位出租紀錄」）
// 受 middleware 保護（需登入）。token 只在伺服器端，前端拿不到。
const ACTIONS = new Set(["createLease", "updateLease", "deleteLease", "addPayment", "deletePayment"]);

export const maxDuration = 30;

export async function GET() {
  try {
    return NextResponse.json(await callParkingScript({ action: "list" }));
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!ACTIONS.has(body?.action)) {
      return NextResponse.json({ ok: false, error: "不支援的動作" }, { status: 400 });
    }
    const { action, lease, payment, id } = body;
    return NextResponse.json(await callParkingScript({ action, lease, payment, id }));
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
