// 伺服器端專用：呼叫 Apps Script「車位出租紀錄-後端」。token 只在這裡用，不可 import 到前端元件。

export async function callParkingScript(payload: Record<string, unknown>) {
  const url = process.env.PARKING_API_URL;
  const token = process.env.PARKING_API_TOKEN;
  if (!url || !token) return { ok: false, error: "尚未設定 PARKING_API_URL / PARKING_API_TOKEN" };
  // Apps Script 會 302 轉址；fetch 跟隨轉址後改用 GET 取回結果（這是正常行為）
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...payload, token }),
    cache: "no-store",
  });
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { ok: false, error: "後端回應格式錯誤（Apps Script 可能還沒部署或權限未開）" };
  }
}
