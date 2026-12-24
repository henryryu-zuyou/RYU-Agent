import { randomBytes } from "crypto";
import { NextRequest, NextResponse } from "next/server";
import { todayStr } from "@/lib/parking";
import { IMAGE_LABELS, PRE_UPLOAD_KEYS, addDays, validateRemoteFields, type ContractFields, type ContractImages } from "@/lib/parking-contract";
import { callParkingScript } from "@/lib/parking-server";
import { finalizeRemote } from "@/lib/parking-remote-server";

// 遠端簽署（管理端，受 middleware 保護）：建立連結／作廢／重新產生契約
export const maxDuration = 60;

const LINK_DAYS = 14;
const DATA_URL = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;
const MAX_IMAGE = 3_000_000;

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (body?.action === "create") {
      const { leaseId, fields, images } = body as { leaseId: string; fields: ContractFields; images?: ContractImages };
      if (!leaseId || !fields) return NextResponse.json({ ok: false, error: "資料不完整" }, { status: 400 });
      const clean: ContractImages = {};
      for (const k of PRE_UPLOAD_KEYS) {
        const v = images?.[k];
        if (!v) continue;
        if (typeof v !== "string" || !DATA_URL.test(v) || v.length > MAX_IMAGE) {
          return NextResponse.json({ ok: false, error: `${IMAGE_LABELS[k]}照片格式不正確或太大，請重新上傳` }, { status: 400 });
        }
        clean[k] = v;
      }
      const missing = validateRemoteFields(fields);
      if (missing.length) return NextResponse.json({ ok: false, error: "還缺：" + missing.join("、") }, { status: 400 });
      return NextResponse.json(
        await callParkingScript({
          action: "createRemote",
          remote: {
            leaseId,
            fields,
            images: clean,
            lessorToken: randomBytes(24).toString("base64url"),
            lesseeToken: randomBytes(24).toString("base64url"),
            expiresAt: addDays(todayStr(), LINK_DAYS),
          },
        }),
      );
    }
    if (body?.action === "cancel" && body.id) {
      return NextResponse.json(await callParkingScript({ action: "cancelRemote", id: String(body.id) }));
    }
    if (body?.action === "finalize" && body.id) {
      return NextResponse.json(await finalizeRemote(String(body.id)));
    }
    return NextResponse.json({ ok: false, error: "不支援的動作" }, { status: 400 });
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
