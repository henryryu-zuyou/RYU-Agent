import { NextRequest, NextResponse } from "next/server";

// 車位出租紀錄：my-portal ↔ Apps Script「車位出租紀錄-後端」（資料存在試算表「車位出租紀錄」）
// 受 middleware 保護（需登入）。token 只在伺服器端，前端拿不到。
const URL_ = process.env.PARKING_API_URL;
const TOKEN = process.env.PARKING_API_TOKEN;

const ACTIONS = new Set(["list", "createLease", "updateLease", "deleteLease", "addPayment", "deletePayment"]);

export const maxDuration = 30;

async function callScript(payload: Record<string, unknown>) {
  if (!URL_ || !TOKEN) {
    return { ok: false, error: "尚未設定 PARKING_API_URL / PARKING_API_TOKEN" };
  }
  // Apps Script 會 302 轉址；fetch 跟隨轉址後改用 GET 取回結果（這是正常行為）
  const res = await fetch(URL_, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, token: TOKEN }),
    cache: "no-store",
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: "後端回應格式錯誤（Apps Script 可能還沒部署或權限未開）" };
  }
}

export async function GET() {
  try {
    return NextResponse.json(await callScript({ action: "list" }));
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!ACTIONS.has(body?.action) || body.action === "list") {
      return NextResponse.json({ ok: false, error: "不支援的動作" }, { status: 400 });
    }
    const { action, lease, payment, id } = body;
    return NextResponse.json(await callScript({ action, lease, payment, id }));
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
