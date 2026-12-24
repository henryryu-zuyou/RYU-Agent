import { NextRequest, NextResponse } from "next/server";
import {
  PARTY_KEYS,
  PRE_UPLOAD_KEYS,
  ROLE_IMAGE_KEYS,
  applyParty,
  maskId,
  validateParty,
  type ContractImages,
  type PartyInfo,
  type SignRole,
} from "@/lib/parking-contract";
import { callParkingScript } from "@/lib/parking-server";
import { TOKEN_RE, finalizeRemote, type RemoteData } from "@/lib/parking-remote-server";

// 遠端簽署（公開，不需登入）：憑連結裡的隨機權杖讀取契約、送出簽名與身分證。
// 權杖 192 位元亂數，猜不到；對方的身分證字號在預覽時遮罩，對方簽署時交的簽名與身分證影像一律不回傳；建立連結時先上傳的甲方文件會給雙方確認。
export const maxDuration = 60;

const DATA_URL = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE = 3_000_000; // 單張 data URL 上限（約 2.2MB）

type Ctx = { params: Promise<{ token: string }> };

export async function GET(_req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return NextResponse.json({ ok: false, error: "連結無效" }, { status: 404 });
  const g = await callParkingScript({ action: "getRemote", signToken: token });
  if (!g.ok) return NextResponse.json({ ok: false, error: g.error === "連結無效" ? "連結無效" : "讀取失敗" }, { status: 404 });
  const d = g.data as RemoteData;
  const role = d.role as SignRole;
  const other: SignRole = role === "lessor" ? "lessee" : "lessor";

  // 預覽用的契約欄位：雙方已送出的資料帶進去；對方身分證字號遮罩
  let fields = applyParty(d.fields, other, d[`${other}Info`]);
  fields = applyParty(fields, role, d[`${role}Info`]);
  const otherId = PARTY_KEYS[other].id;
  fields = { ...fields, [otherId]: maskId(fields[otherId] as string) };

  const mine = PARTY_KEYS[role];
  const myInfo: PartyInfo = {
    id: fields[mine.id] as string,
    addr: fields[mine.addr] as string,
    phone: fields[mine.phone] as string,
  };
  const r = d.remote;
  const today = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
  return NextResponse.json({
    ok: true,
    data: {
      role,
      status: r.status,
      expired: r.status === "待簽署" && !!r.expiresAt && today > r.expiresAt,
      expiresAt: r.expiresAt,
      mySignedAt: r[`${role}SignedAt`],
      otherSignedAt: r[`${other}SignedAt`],
      contractId: r.contractId,
      fields,
      myInfo,
      audit: d.audit,
      attachments: d.attachments || {},
      uploaded: d.uploaded || [],
    },
  });
}

export async function POST(req: NextRequest, { params }: Ctx) {
  const { token } = await params;
  if (!TOKEN_RE.test(token)) return NextResponse.json({ ok: false, error: "連結無效" }, { status: 404 });
  try {
    const { role, info, images, agree } = (await req.json()) as {
      role: SignRole;
      info: PartyInfo;
      images: ContractImages;
      agree: boolean;
    };
    if (!agree) return NextResponse.json({ ok: false, error: "請勾選同意契約內容" }, { status: 400 });
    if (role !== "lessor" && role !== "lessee") return NextResponse.json({ ok: false, error: "資料不完整" }, { status: 400 });
    const party: PartyInfo = { id: String(info?.id || "").trim().toUpperCase(), addr: String(info?.addr || ""), phone: String(info?.phone || ""), name: String(info?.name || "").trim().slice(0, 50) };
    const bad = validateParty(party);
    if (bad.length) return NextResponse.json({ ok: false, error: "請確認：" + bad.join("、") }, { status: 400 });

    const clean: ContractImages = {};
    for (const k of ROLE_IMAGE_KEYS[role]) {
      const v = images?.[k];
      if (!v && PRE_UPLOAD_KEYS.includes(k)) continue; // 可能建立時已上傳；真的缺少由 Apps Script 擋
      if (!v || !DATA_URL.test(v) || v.length > MAX_IMAGE) {
        return NextResponse.json({ ok: false, error: "簽名或證件照片不完整，請重新操作" }, { status: 400 });
      }
      clean[k] = v;
    }

    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
    const sub = await callParkingScript({
      action: "submitRemote",
      signToken: token,
      info: party,
      images: clean,
      ip,
      ua: req.headers.get("user-agent") || "",
    });
    if (!sub.ok) return NextResponse.json(sub, { status: 400 });
    // Apps Script 依權杖判斷角色；跟前端送來的不一致代表連結被換過，不採用
    if (sub.data.role !== role) return NextResponse.json({ ok: false, error: "連結身分不符" }, { status: 400 });

    let finalized = false;
    if (sub.data.bothSigned) {
      const fin = await finalizeRemote(sub.data.id);
      finalized = !!fin.ok;
    }
    return NextResponse.json({ ok: true, data: { bothSigned: sub.data.bothSigned, finalized } });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
