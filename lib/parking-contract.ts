// 停車位租賃契約書：欄位、預設值（由車位租約帶入）、契約 HTML 產生
// 範本原文見 content/parking-contract-template.md；條文固定，只有【】處會帶值。
// 同一份 HTML 同時用在：簽約頁預覽、Apps Script 轉 PDF。改條文改這裡一處即可。

import { num, todayStr, type Lease } from "@/lib/parking";

export type ContractFields = {
  lessorName: string; // 甲方（出租人）
  lesseeName: string; // 乙方（承租人）
  reviewDate: string; // 審閱日期 YYYY-MM-DD
  spotAddress: string; // 停車位地址（含樓層）
  spot: string; // 車位編號
  spotKind: "平面" | "機械上層" | "機械下層";
  vehicle: "汽車" | "機車";
  plate: string;
  startDate: string;
  endDate: string;
  periodAmount: string;
  cycleMonths: string;
  payMethod: "現金" | "轉帳" | "其他";
  bankName: string; // 例：郵局(700)
  bankAccount: string;
  payOther: string;
  deposit: string;
  handover: string; // 移交物
  lessorId: string;
  lessorAddr: string;
  lessorPhone: string;
  lesseeId: string;
  lesseeAddr: string;
  lesseePhone: string;
  signDate: string;
};

export type ContractImageKey =
  | "sigReview"
  | "sigLessor"
  | "sigLessee"
  | "idLessorFront"
  | "idLessorBack"
  | "idLesseeFront"
  | "idLesseeBack"
  | "deedLessor"
  | "passbookLessor";

export type ContractImages = Partial<Record<ContractImageKey, string>>; // data URL

export const IMAGE_LABELS: Record<ContractImageKey, string> = {
  sigReview: "乙方審閱簽名",
  sigLessor: "甲方簽名",
  sigLessee: "乙方簽名",
  idLessorFront: "甲方身分證正面",
  idLessorBack: "甲方身分證反面",
  idLesseeFront: "乙方身分證正面",
  idLesseeBack: "乙方身分證反面",
  deedLessor: "車位權狀",
  passbookLessor: "甲方存摺封面",
};

// 選填的影像：沒上傳也能簽約，契約不會出現該附件（必填的只有簽名）
export const OPTIONAL_IMAGES: ContractImageKey[] = ["idLessorFront", "idLessorBack", "idLesseeFront", "idLesseeBack", "deedLessor", "passbookLessor"];

// 建立契約時可先上傳的甲方文件（都可留空；身分證沒先傳，甲方在簽署連結也能補）
export const PRE_UPLOAD_KEYS: ContractImageKey[] = ["idLessorFront", "idLessorBack", "deedLessor", "passbookLessor"];

// 這些欄位會存進「契約紀錄」，下次同一筆租約續約時自動帶入（不含身分證字號／戶籍地址等個資）
export const REUSABLE_KEYS: (keyof ContractFields)[] = ["spotAddress", "payMethod", "bankName", "bankAccount", "payOther", "handover"];

export const REQUIRED: [keyof ContractFields, string][] = [
  ["lessorName", "甲方姓名"],
  ["lesseeName", "乙方姓名"],
  ["reviewDate", "審閱日期"],
  ["spotAddress", "停車位地址"],
  ["spot", "車位編號"],
  ["plate", "車號"],
  ["startDate", "起租日"],
  ["endDate", "到期日"],
  ["periodAmount", "每期租金"],
  ["cycleMonths", "繳費週期"],
  ["deposit", "押金"],
  ["handover", "移交物"],
  ["lessorId", "甲方身分證字號"],
  ["lessorAddr", "甲方戶籍住址"],
  ["lessorPhone", "甲方電話"],
  ["lesseeId", "乙方身分證字號"],
  ["lesseeAddr", "乙方戶籍住址"],
  ["lesseePhone", "乙方電話"],
];

export function contractDefaults(l: Lease, reuse: Partial<ContractFields> = {}): ContractFields {
  const cycle = Math.max(1, Math.round(num(l.cycleMonths)) || 1);
  const spotKind: ContractFields["spotKind"] = l.spotType.includes("上層")
    ? "機械上層"
    : l.spotType.includes("下層")
      ? "機械下層"
      : "平面";
  const today = todayStr();
  return {
    lessorName: l.ownerName,
    lesseeName: l.tenantName,
    reviewDate: addDays(today, -3),
    spotAddress: reuse.spotAddress || l.community,
    spot: l.spot,
    spotKind,
    vehicle: l.spotType.includes("機車") ? "機車" : "汽車",
    plate: l.plate,
    startDate: l.startDate,
    endDate: l.endDate,
    periodAmount: String(num(l.periodAmount) || num(l.monthlyRent) * cycle || ""),
    cycleMonths: String(cycle),
    payMethod: (reuse.payMethod as ContractFields["payMethod"]) || "轉帳",
    bankName: reuse.bankName || "",
    bankAccount: reuse.bankAccount || "",
    payOther: reuse.payOther || "",
    deposit: l.deposit ? String(num(l.deposit)) : "",
    handover: reuse.handover || l.remote || "",
    lessorId: "",
    lessorAddr: "",
    lessorPhone: "",
    lesseeId: "",
    lesseeAddr: "",
    lesseePhone: l.tenantPhone,
    signDate: today,
  };
}

export function addDays(date: string, n: number): string {
  const t = Date.parse(date + "T00:00:00Z") + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

// 2027-01-01 → 「116 年 1 月 1 日」
export function roc(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date || "");
  if (!m) return "＿＿ 年 ＿ 月 ＿ 日";
  return `${Number(m[1]) - 1911} 年 ${Number(m[2])} 月 ${Number(m[3])} 日`;
}

// 租期月數：起租日到「到期日隔天」相差幾個月（1/1~12/31 = 12）
export function leaseMonths(start: string, end: string): number {
  if (!start || !end) return 0;
  const e = addDays(end, 1);
  const [y1, m1, d1] = start.split("-").map(Number);
  const [y2, m2, d2] = e.split("-").map(Number);
  let months = (y2 - y1) * 12 + (m2 - m1);
  if (d2 < d1) months -= 1;
  return Math.max(months, 0);
}

export function contractSummary(f: ContractFields) {
  const cycle = Math.max(1, Math.round(num(f.cycleMonths)) || 1);
  const months = leaseMonths(f.startDate, f.endDate);
  const periods = months ? Math.ceil(months / cycle) : 0;
  return { cycle, months, periods };
}

export function validateContract(f: ContractFields, images: ContractImages): string[] {
  const missing = REQUIRED.filter(([k]) => !String(f[k] || "").trim()).map(([, label]) => label);
  if (f.payMethod === "轉帳" && (!f.bankName.trim() || !f.bankAccount.trim())) missing.push("轉帳銀行與帳號");
  if (f.payMethod === "其他" && !f.payOther.trim()) missing.push("其他付款方式說明");
  (Object.keys(IMAGE_LABELS) as ContractImageKey[]).forEach(k => {
    if (!images[k] && !OPTIONAL_IMAGES.includes(k)) missing.push(IMAGE_LABELS[k]);
  });
  return missing;
}

// ---------- 遠端簽署 ----------

export type SignRole = "lessor" | "lessee";
// name：只有管理端沒填乙方姓名時，才由乙方在簽署連結自己填
export type PartyInfo = { id: string; addr: string; phone: string; name?: string };
export type SignAudit = Partial<Record<SignRole, { signedAt: string; ip: string } | null>>;

export const ROLE_LABEL: Record<SignRole, string> = { lessor: "甲方（出租人）", lessee: "乙方（承租人）" };

// 各方要自己簽／拍的影像（權狀、存摺不在此：由管理端建立連結前上傳，雙方簽署時都看得到）
export const ROLE_IMAGE_KEYS: Record<SignRole, ContractImageKey[]> = {
  lessor: ["sigLessor", "idLessorFront", "idLessorBack"],
  lessee: ["sigReview", "sigLessee", "idLesseeFront", "idLesseeBack"],
};

// 雙方個資（遠端簽署時由各方自己填，管理端可留空）
export const PARTY_KEYS: Record<SignRole, { id: keyof ContractFields; addr: keyof ContractFields; phone: keyof ContractFields }> = {
  lessor: { id: "lessorId", addr: "lessorAddr", phone: "lessorPhone" },
  lessee: { id: "lesseeId", addr: "lesseeAddr", phone: "lesseePhone" },
};
const PERSONAL = new Set<keyof ContractFields>(["lessorId", "lessorAddr", "lessorPhone", "lesseeId", "lesseeAddr", "lesseePhone"]);

// 乙方欄位：管理端填寫時都可留空，簽署時（遠端連結或現場簽名）才必填
export const LESSEE_KEYS: (keyof ContractFields)[] = ["lesseeName", "lesseeId", "lesseeAddr", "lesseePhone"];
export const LESSEE_FIELD_LABELS = REQUIRED.filter(([k]) => LESSEE_KEYS.includes(k)).map(([, label]) => label);

// 建立遠端簽署連結前要填好的（不含乙方姓名、雙方身分證字號／地址／電話）
export function validateRemoteFields(f: ContractFields): string[] {
  const missing = REQUIRED.filter(([k]) => !PERSONAL.has(k) && k !== "lesseeName" && !String(f[k] || "").trim()).map(([, label]) => label);
  if (f.payMethod === "轉帳" && (!f.bankName.trim() || !f.bankAccount.trim())) missing.push("轉帳銀行與帳號");
  if (f.payMethod === "其他" && !f.payOther.trim()) missing.push("其他付款方式說明");
  return missing;
}

// 身分證字號／居留證號：1 英文字＋第 2 碼英文或數字＋8 碼數字
export const ID_PATTERN = /^[A-Z][A-Z0-9]\d{8}$/;

export function validateParty(info: PartyInfo): string[] {
  const out: string[] = [];
  if (!ID_PATTERN.test(info.id.trim().toUpperCase())) out.push("身分證字號（格式不正確）");
  if (!info.addr.trim()) out.push("戶籍住址");
  if (!/^[0-9+\-()# ]{8,20}$/.test(info.phone.trim())) out.push("聯絡電話");
  return out;
}

// A123456789 → A12****789（遠端預覽時遮住對方的身分證字號）
export function maskId(id: string): string {
  const s = String(id || "");
  return s.length >= 7 ? s.slice(0, 3) + "****" + s.slice(-3) : s;
}

export function applyParty(f: ContractFields, role: SignRole, info: PartyInfo | null | undefined): ContractFields {
  if (!info) return f;
  const k = PARTY_KEYS[role];
  return { ...f, [k.id]: info.id.trim().toUpperCase(), [k.addr]: info.addr.trim(), [k.phone]: info.phone.trim() };
}

// 所有證件照片的浮水印：限「地址＋車位編號」車位租賃契約使用
export function photoWatermark(f: Pick<ContractFields, "spotAddress" | "spot">): string {
  return `限${f.spotAddress.trim()}${f.spot.trim()}車位租賃契約使用`;
}

// ---------- 契約 HTML ----------

const esc = (s: string) =>
  String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const box = (on: boolean) => (on ? "■" : "□");

// 欄位值：有值用底線框起來；沒值顯示空白底線
const v = (s: string) => (String(s || "").trim() ? `<span class="fv">${esc(s)}</span>` : `<span class="fv empty">　　　　</span>`);

const money = (s: string) => (num(s) ? num(s).toLocaleString("en-US") : "");

// 讀 PNG 檔頭的寬高（簽名是 PNG）；讀不到回 null
function pngSize(dataUrl: string): { w: number; h: number } | null {
  const m = /^data:image\/png;base64,(.{0,64})/.exec(dataUrl);
  if (!m) return null;
  try {
    const bin = atob(m[1].slice(0, 32));
    const u32 = (o: number) => ((bin.charCodeAt(o) << 24) | (bin.charCodeAt(o + 1) << 16) | (bin.charCodeAt(o + 2) << 8) | bin.charCodeAt(o + 3)) >>> 0;
    return { w: u32(16), h: u32(20) };
  } catch {
    return null;
  }
}

// 簽名：依原比例縮進 200×56 的框，直接寫死寬高（Google 轉 PDF 不吃 max-width）
function sigImg(src: string | undefined, alt: string) {
  if (!src) return `<span class="sig placeholder">${esc(alt)}</span>`;
  const size = pngSize(src);
  const scale = size ? Math.min(200 / size.w, 56 / size.h, 1.5) : 1;
  const w = size ? Math.round(size.w * scale) : 160;
  const h = size ? Math.round(size.h * scale) : 48;
  return `<img class="sig" src="${src}" alt="${esc(alt)}" width="${w}" height="${h}" style="width:${w}px;height:${h}px">`;
}

// 讀 JPEG 的寬高（照片一律壓成 JPEG）：逐段找 SOF；讀不到回 null
function jpegSize(dataUrl: string): { w: number; h: number } | null {
  const m = /^data:image\/jpeg;base64,/.exec(dataUrl);
  if (!m) return null;
  try {
    const b64 = dataUrl.slice(m[0].length, m[0].length + 87380);
    const bin = atob(b64.slice(0, b64.length - (b64.length % 4)));
    const u16 = (o: number) => (bin.charCodeAt(o) << 8) | bin.charCodeAt(o + 1);
    for (let o = 2; o + 9 < bin.length && bin.charCodeAt(o) === 0xff; o += 2 + u16(o + 2)) {
      const t = bin.charCodeAt(o + 1);
      if (t >= 0xc0 && t <= 0xc3) return { w: u16(o + 7), h: u16(o + 5) };
    }
  } catch {}
  return null;
}

// 權狀／存摺影本：各自獨立一頁，依原比例縮進 600×800（直式照片才不會超出 A4 被切頁）；沒上傳就不出現
function attachmentHtml(title: string, src: string | undefined): string {
  if (!src) return "";
  const size = jpegSize(src) || pngSize(src) || { w: 600, h: 800 };
  const scale = Math.min(600 / size.w, 800 / size.h);
  const w = Math.round(size.w * scale);
  const h = Math.round(size.h * scale);
  return `
<div class="ids">
<h2>附件：${esc(title)}影本</h2>
<p><img class="deed" src="${src}" alt="${esc(title)}" width="${w}" height="${h}" style="width:${w}px;height:${h}px"></p>
</div>`;
}

function img(src: string | undefined, cls: string, alt: string) {
  if (cls === "sig") return sigImg(src, alt);
  return src ? `<img class="${cls}" src="${src}" alt="${esc(alt)}">` : `<span class="${cls} placeholder">${esc(alt)}</span>`;
}

export const CONTRACT_CSS = `
.pc{font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;color:#111;font-size:14px;line-height:1.85}
.pc h1{text-align:center;font-size:22px;margin:0 0 16px;letter-spacing:2px}
.pc h2{font-size:15px;margin:14px 0 4px}
.pc p{margin:4px 0}
.pc ul{margin:2px 0 2px 1.4em;padding:0}
.pc li{margin:2px 0}
.pc .fv{border-bottom:1px solid #333;padding:0 4px}
.pc .fv.empty{color:transparent}
.pc .sig{vertical-align:middle}
.pc .sig.placeholder{display:inline-block;width:160px;height:40px;border-bottom:1px solid #333;color:#bbb;font-size:11px;vertical-align:bottom}
.pc .parties{margin-top:24px}
.pc .party{margin-bottom:16px}
.pc .audit{margin-top:14px;font-size:11px;color:#555;line-height:1.6}
.pc .audit ul{margin:0 0 0 1.2em}
.pc .ids{page-break-before:always;break-before:page}
.pc .idrow{display:flex;gap:12px;margin:8px 0 18px}
.pc .idrow div{flex:1;text-align:center;font-size:12px;color:#444}
.pc .id{width:100%;max-height:220px;object-fit:contain;border:1px solid #ccc}
.pc .deed{max-width:100%;object-fit:contain}
.pc .id.placeholder{display:flex;align-items:center;justify-content:center;height:140px;border:1px dashed #bbb;color:#bbb}
`;

function auditHtml(f: ContractFields, audit?: SignAudit): string {
  if (!audit || (!audit.lessor && !audit.lessee)) return "";
  const line = (role: SignRole, name: string) => {
    const a = audit[role];
    return a ? `<li>${ROLE_LABEL[role]} ${esc(name)}：${esc(a.signedAt)}（台北時間）透過專屬連結簽署${a.ip ? `，IP ${esc(a.ip)}` : ""}</li>` : "";
  };
  return `<div class="audit"><p>電子簽署紀錄：</p><ul>${line("lessor", f.lessorName)}${line("lessee", f.lesseeName)}</ul></div>`;
}

// paper：甲方已線上簽、乙方改簽紙本的列印版。乙方沒填的地方印成手寫底線（直接用全形底線字元，不靠 CSS，轉 PDF 才穩）
export function contractBodyHtml(f: ContractFields, images: ContractImages = {}, audit?: SignAudit, paper = false): string {
  const hand = (s: string, n: number) => (paper && !String(s || "").trim() ? "＿".repeat(n) : v(s));
  const handSig = (src: string | undefined, alt: string) => (paper && !src ? "＿".repeat(12) : img(src, "sig", alt));
  const gap = paper ? ' style="margin:20px 0"' : ""; // 手寫欄要留高一點
  const signDate = paper && !f.signDate ? "＿＿＿ 年 ＿＿ 月 ＿＿ 日" : v(roc(f.signDate));
  // 身分證照片是選填：只列有上傳的那一方，雙方都沒有就不出現這一頁；紙本版留乙方黏貼欄（可不貼）
  const idCell = (src: string | undefined, side: string) => `<div>${src ? `${img(src, "id", `身分證${side}`)}<br>${side}` : ""}</div>`;
  const idBlock = (title: string, front?: string, back?: string) =>
    front || back ? `<p>${title}</p>\n<div class="idrow">${idCell(front, "正面")}${idCell(back, "反面")}</div>\n` : "";
  const lesseeIds = paper && !images.idLesseeFront && !images.idLesseeBack
    ? `<p>乙方（承租人）</p>\n<table border="1" cellspacing="0" cellpadding="0" width="640" style="border-collapse:collapse;width:640px"><tr>${["正面", "反面"].map(s => `<td width="320" height="200" align="center" valign="middle" style="width:320px;height:200px;color:#999;font-size:12px">身分證${s}影本黏貼處（選填）</td>`).join("")}</tr></table>\n`
    : idBlock("乙方（承租人）", images.idLesseeFront, images.idLesseeBack);
  const ids = idBlock("甲方（出租人）", images.idLessorFront, images.idLessorBack) + lesseeIds;
  const { cycle, months, periods } = contractSummary(f);
  const pay =
    f.payMethod === "現金"
      ? `${box(true)}現金　${box(false)}轉帳至甲方指定帳戶　${box(false)}其他`
      : f.payMethod === "轉帳"
        ? `${box(false)}現金　${box(true)}轉帳至甲方指定帳戶（${v(f.bankName)}，帳號 ${v(f.bankAccount)}）　${box(false)}其他`
        : `${box(false)}現金　${box(false)}轉帳至甲方指定帳戶　${box(true)}其他：${v(f.payOther)}`;

  return `<div class="pc">
<h1>停車位租賃契約書</h1>
<p>立契約書人：出租人 ${v(f.lessorName)}（以下簡稱甲方）</p>
<p>立契約書人：承租人 ${hand(f.lesseeName, 8)}（以下簡稱乙方）</p>
<p>茲因停車位租賃事宜，雙方合意訂立本契約，約款如下，以資共同遵守：</p>
<p>契約審閱期：本契約於中華民國 ${v(roc(f.reviewDate))} 經乙方攜回審閱 3 日（不得少於3日）。</p>
<p${gap}>乙方簽名：${handSig(images.sigReview, "乙方審閱簽名")}</p>

<h2>第一條　租賃標的</h2>
<ul>
<li>停車位地址：${v(f.spotAddress)}，車位編號：${v(f.spot)}。</li>
<li>車位型式：${box(f.spotKind === "平面")}平面車位　${box(f.spotKind !== "平面")}機械車位（${box(f.spotKind === "機械上層")}上層 ${box(f.spotKind === "機械下層")}下層）</li>
<li>適用車種：${box(f.vehicle === "汽車")}汽車　${box(f.vehicle === "機車")}機車。</li>
<li>指定使用車輛車號：${v(f.plate)}。</li>
</ul>

<h2>第二條　租賃期間</h2>
<p>自民國 ${v(roc(f.startDate))} 起至民國 ${v(roc(f.endDate))} 止，共計 ${v(String(months || ""))} 個月。</p>

<h2>第三條　租金及付款方式</h2>
<ul>
<li>租金每期新台幣 ${v(money(f.periodAmount))} 元整，以 ${v(String(cycle))} 個月為一期，共計 ${v(String(periods || ""))} 期，乙方應於每期開始前 15 日內支付。</li>
<li>付款方式：${pay}。</li>
<li>租期內甲方不得調漲租金。</li>
</ul>

<h2>第四條　押金</h2>
<ul>
<li>押金新台幣 ${v(money(f.deposit))} 元整，於簽約時交付甲方。</li>
<li>押金僅作為擔保乙方租金、移交物及損害賠償債務之用，不得作為違約金。</li>
<li>乙方返還車位及移交物後 14 日內，甲方應扣除乙方尚未清償之租金、費用及依本契約應負擔之損害賠償後，將餘額無息返還乙方；有扣除時，應以書面列明扣除項目及金額。</li>
</ul>

<h2>第五條　移交物</h2>
<ul>
<li>移交物：${v(f.handover)}。</li>
<li>移交物遺失、故障或毀損可歸責於乙方者，甲方得自押金中扣除。</li>
</ul>

<h2>第六條　使用限制</h2>
<ul>
<li>乙方不得將車位之全部或一部轉租、分租或以其他方式提供他人使用。</li>
<li>本車位僅供第一條指定車號之車輛停放。乙方換車時，應事先以書面（含簡訊、LINE、電子郵件）通知甲方變更車號，經甲方回覆確認後即可使用，甲方無正當理由不得拒絕。</li>
<li>乙方應遵守本停車場所在社區或管理單位所訂之停車管理規定。</li>
<li>車位僅供停車使用，不得存放物品、洗車或作其他用途；不得停放載有易燃、易爆或其他危險物品之車輛。</li>
<li>非機車位者，不得停放機車或腳踏車。</li>
</ul>

<h2>第七條　保管責任及甲方維護義務</h2>
<p>本契約僅出租停車位，甲方對停放之車輛及車內物品不負保管責任。但因可歸責於甲方之事由致車輛毀損、滅失或車內物品遺失者，不在此限。</p>

<h2>第八條　損害賠償</h2>
<p>乙方應以善良管理人之注意使用車位。乙方或其受僱人、經乙方允許使用車位之人，因故意或過失毀損車位、停車場設備或其他公共部分時，乙方應負損害賠償責任；但因天災等不可抗力所致者，不在此限。</p>

<h2>第九條　違約及終止</h2>
<ul>
<li>乙方遲付租金，經甲方以書面定 7 日以上期限催告仍未支付者，甲方得終止本契約。</li>
<li>乙方違反第六條第一項（轉租）或第二項（未經通知由他車停放），經甲方以書面通知限期改善而未改善，或改善後再次違反者，甲方得終止本契約。</li>
<li>乙方有前二項情形致甲方受有損害者，甲方得請求賠償，並得自押金中扣抵；押金不足抵償時，乙方應補足。</li>
</ul>

<h2>第十條　提前終止</h2>
<p>租期屆滿前，任一方擬提前終止本契約時，應於三十日前以書面通知他方，雙方互不請求賠償。乙方已預付超過終止日之租金，甲方應按日數比例退還。</p>

<h2>第十一條　返還車位</h2>
<ul>
<li>租期屆滿或契約終止時，乙方應即騰空車位並返還移交物。</li>
<li>乙方逾期未騰空返還者，應自屆滿或終止之翌日起至返還之日止，按日支付以「月租金÷30」計算之 1 倍作為違約金。</li>
<li>乙方騰空車位後仍有遺留物者，甲方應以書面通知乙方於 7 日內取回；逾期未取回者，視為乙方拋棄所有權，由甲方處理，處理費用得向乙方請求或自押金中扣除。</li>
<li>租金計算至車位騰空且移交物返還之日止；移交物遺失者，依第五條第二項賠償後，以騰空車位之日為退租日。</li>
</ul>

<h2>第十二條　續約</h2>
<p>租期屆滿前 15 日，雙方得協議續約；乙方於租期屆滿前 15 日內將下期租金交付甲方且甲方收受者，視為依原條件續租 ${v(String(cycle))} 個月。</p>

<h2>第十三條　通知送達</h2>
<p>雙方之通知應以書面送達本契約所載地址，或以雙方約定之電子方式（簡訊、LINE、電子郵件）為之。地址或聯絡方式變更時，應即以書面通知他方。</p>

<h2>第十四條　管轄法院</h2>
<p>因本契約涉訟時，雙方同意以停車位所在地之地方法院為第一審管轄法院。但不得排除消費者保護法第四十七條或民事訴訟法第四百三十六條之九小額訴訟管轄法院之適用。</p>

<h2>第十五條　其他</h2>
<ul>
<li>本契約如有未盡事宜，依民法及相關法令規定，或由雙方以書面協議補充。</li>
<li>本契約條款如有對乙方較不利於法令規定者，依法令規定。</li>
<li>本契約一式二份，甲、乙雙方各執正本一份為憑，自簽約日起生效。</li>
</ul>

<div class="parties">
<div class="party">
<p>立契約書人（甲方）：${v(f.lessorName)}　簽名：${img(images.sigLessor, "sig", "甲方簽名")}</p>
<p>身分證字號：${v(f.lessorId)}</p>
<p>戶籍住址：${v(f.lessorAddr)}</p>
<p>聯絡電話：${v(f.lessorPhone)}</p>
</div>
<div class="party">
<p${gap}>立契約書人（乙方）：${hand(f.lesseeName, 8)}　簽名：${handSig(images.sigLessee, "乙方簽名")}</p>
<p${gap}>身分證字號：${hand(f.lesseeId, 14)}</p>
<p${gap}>戶籍住址：${hand(f.lesseeAddr, 30)}</p>
<p${gap}>聯絡電話：${hand(f.lesseePhone, 14)}</p>
</div>
<p${gap}>簽約日期：中華民國 ${signDate}</p>
${auditHtml(f, audit)}
</div>

${ids ? `<div class="ids">\n<h2>立契約書人身分證影本</h2>\n${ids}</div>` : ""}${attachmentHtml("車位權狀", images.deedLessor)}${attachmentHtml("甲方存摺封面", images.passbookLessor)}
</div>`;
}

// 給 Apps Script 轉 PDF 的完整文件
export function contractDocumentHtml(f: ContractFields, images: ContractImages, audit?: SignAudit, paper = false): string {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>@page{size:A4;margin:16mm 16mm}body{margin:0}${CONTRACT_CSS}</style></head><body>${contractBodyHtml(f, images, audit, paper)}</body></html>`;
}
