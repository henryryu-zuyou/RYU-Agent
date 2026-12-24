// 伺服器端專用：遠端簽署雙方都簽完後，組契約 HTML、請 Apps Script 轉 PDF 並建立契約紀錄。
// 由公開簽署 API（第二位簽署人送出時）與管理端「重新產生契約」共用。
import { callParkingScript } from "@/lib/parking-server";
import {
  REUSABLE_KEYS,
  applyParty,
  contractDocumentHtml,
  validateContract,
  type ContractFields,
  type ContractImages,
  type PartyInfo,
  type SignAudit,
} from "@/lib/parking-contract";

export type RemoteData = {
  role: "lessor" | "lessee" | null;
  remote: {
    id: string;
    leaseId: string;
    status: string;
    lessorName: string;
    lesseeName: string;
    spot: string;
    lessorSignedAt: string;
    lesseeSignedAt: string;
    expiresAt: string;
    contractId: string;
    completedAt: string;
  };
  fields: ContractFields;
  lessorInfo: PartyInfo | null;
  lesseeInfo: PartyInfo | null;
  audit: SignAudit;
  images?: ContractImages;
  attachments?: ContractImages; // 甲方先上傳的文件，只在待簽署且未過期時回傳給簽署人
  uploaded?: string[]; // 建立時已先上傳的文件 key
};

export const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;

export async function finalizeRemote(remoteId: string) {
  const g = await callParkingScript({ action: "getRemote", id: remoteId, withImages: true });
  if (!g.ok) return g;
  const d = g.data as RemoteData;
  // 簽約日＝後簽的那一方簽署當天
  const signDate = [d.remote.lessorSignedAt, d.remote.lesseeSignedAt].sort().pop()!.slice(0, 10);
  let f: ContractFields = { ...d.fields, signDate };
  f = applyParty(f, "lessor", d.lessorInfo);
  f = applyParty(f, "lessee", d.lesseeInfo);
  const images = d.images || {};
  const missing = validateContract(f, images);
  if (missing.length) return { ok: false, error: "契約資料不完整：" + missing.join("、") };

  const reuse: Partial<ContractFields> = {};
  REUSABLE_KEYS.forEach(k => ((reuse as Record<string, string>)[k] = f[k] as string));
  return callParkingScript({
    action: "finalizeRemote",
    id: remoteId,
    signDate,
    html: contractDocumentHtml(f, images, d.audit),
    reuse: JSON.stringify(reuse),
  });
}

// 紙本版 PDF：甲方已線上簽、乙方要簽紙本時，由甲方憑自己的連結下載。
// 只轉檔不存檔，也不改變簽署狀態；簽約日期留白手寫。
export async function paperPdf(signToken: string) {
  const g = await callParkingScript({ action: "getRemote", signToken, withImages: true });
  if (!g.ok) return g;
  const d = g.data as RemoteData;
  if (d.role !== "lessor") return { ok: false, error: "只有甲方可以下載紙本簽署版" };
  if (d.remote.status !== "待簽署" || !d.remote.lessorSignedAt) return { ok: false, error: "甲方簽署後、乙方尚未簽署時才能下載紙本簽署版" };
  const f = applyParty({ ...d.fields, signDate: "" }, "lessor", d.lessorInfo);
  return callParkingScript({ action: "paperPdf", signToken, html: contractDocumentHtml(f, d.images || {}, d.audit, true) });
}
