import { NextRequest, NextResponse } from "next/server";
import { callParkingScript } from "@/lib/parking-server";
import {
  IMAGE_LABELS,
  REUSABLE_KEYS,
  contractDocumentHtml,
  validateContract,
  type ContractFields,
  type ContractImageKey,
  type ContractImages,
} from "@/lib/parking-contract";

// 簽約送出：組契約 HTML（含簽名與身分證影像）→ Apps Script 轉 PDF、存到雲端硬碟「車位契約」資料夾
// 受 middleware 保護（/api/parking/:path*）。
export const maxDuration = 60;

const DATA_URL = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/;

export async function POST(req: NextRequest) {
  try {
    const { leaseId, fields, images } = (await req.json()) as {
      leaseId: string;
      fields: ContractFields;
      images: ContractImages;
    };
    if (!leaseId || !fields) return NextResponse.json({ ok: false, error: "資料不完整" }, { status: 400 });

    // 只收我們認得的影像欄位，且必須是 png/jpeg data URL
    const clean: ContractImages = {};
    for (const k of Object.keys(IMAGE_LABELS) as ContractImageKey[]) {
      const v = images?.[k];
      if (!v) continue;
      if (!DATA_URL.test(v)) return NextResponse.json({ ok: false, error: `${IMAGE_LABELS[k]}格式不正確，請重新上傳` }, { status: 400 });
      clean[k] = v;
    }
    const missing = validateContract(fields, clean);
    if (missing.length) return NextResponse.json({ ok: false, error: "還缺：" + missing.join("、") }, { status: 400 });

    const reuse: Partial<ContractFields> = {};
    REUSABLE_KEYS.forEach(k => ((reuse as Record<string, string>)[k] = fields[k] as string));

    const result = await callParkingScript({
      action: "saveContract",
      contract: {
        leaseId,
        signDate: fields.signDate,
        lesseeName: fields.lesseeName,
        spot: fields.spot,
        html: contractDocumentHtml(fields, clean),
        images: Object.fromEntries(
          (Object.keys(clean) as ContractImageKey[]).map(k => [IMAGE_LABELS[k], clean[k]]),
        ),
        reuse: JSON.stringify(reuse),
      },
    });
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ ok: false, error: String(err) }, { status: 500 });
  }
}
