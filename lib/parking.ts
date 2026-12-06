// 車位出租紀錄：型別、欄位定義、繳費期別計算（前後端共用，不含金鑰）

export type Lease = {
  id: string;
  community: string; // 社區／地址
  spot: string; // 車位編號
  spotType: string; // 車位類型
  ownerName: string;
  ownerHouse: string; // 對應房源
  tenantName: string;
  tenantPhone: string;
  plate: string;
  tenantRelation: string; // 本社區房客：是（xx 房客）／否
  startDate: string; // YYYY-MM-DD
  endDate: string;
  terminatedDate: string; // 提前終止日（選填）
  monthlyRent: string;
  deposit: string;
  cycleMonths: string; // 繳費週期（月）
  periodAmount: string; // 每期金額
  firstDueDate: string; // 首期繳費日
  collector: string; // 收款方式：屋主自收／我們代收
  remote: string; // 遙控器／磁扣
  agent: string;
  note: string;
  createdAt: string;
  updatedAt: string;
};

export type Payment = {
  id: string;
  leaseId: string;
  period: string; // 期別（第幾期）
  dueDate: string;
  amount: string;
  paidDate: string;
  method: string;
  note: string;
  createdAt: string;
};

export const SPOT_TYPES = ["平面汽車位", "機械汽車位（上層）", "機械汽車位（下層）", "機車位", "其他"];
export const COLLECTORS = ["屋主自收", "我們代收"];
export const PAY_METHODS = ["匯款", "現金", "其他"];
export const CYCLE_PRESETS = [1, 3, 6, 12];

export const EXPIRING_DAYS = 60;

// ---------- 日期工具（一律用 YYYY-MM-DD 字串，避免時區飄移） ----------

export function todayStr(): string {
  // 台北時間的今天
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");

// 加 n 個月；遇到月底自動貼齊（1/31 + 1 個月 = 2/28）
export function addMonths(date: string, n: number): string {
  const [y, m, d] = date.split("-").map(Number);
  const total = y * 12 + (m - 1) + n;
  const ny = Math.floor(total / 12);
  const nm = total % 12; // 0-based
  const lastDay = new Date(Date.UTC(ny, nm + 1, 0)).getUTCDate();
  const nd = Math.min(d, lastDay);
  return `${ny}-${String(nm + 1).padStart(2, "0")}-${String(nd).padStart(2, "0")}`;
}

export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86400000);
}

export const num = (s: string) => {
  const n = Number(String(s || "").replace(/[,\s$]/g, ""));
  return Number.isFinite(n) ? n : 0;
};

export const money = (n: number) => "$" + n.toLocaleString("en-US");

// ---------- 狀態 ----------

export type LeaseStatus = "active" | "expiring" | "ended" | "upcoming";

// 實際結束日：有提前終止日用終止日，否則用到期日
export const effectiveEnd = (l: Lease) => (isDate(l.terminatedDate) ? l.terminatedDate : l.endDate);

export function leaseStatus(l: Lease, today = todayStr()): LeaseStatus {
  const end = effectiveEnd(l);
  if (isDate(end) && end < today) return "ended";
  if (isDate(l.startDate) && l.startDate > today) return "upcoming";
  if (isDate(end) && daysBetween(today, end) <= EXPIRING_DAYS) return "expiring";
  return "active";
}

export const STATUS_LABEL: Record<LeaseStatus, string> = {
  active: "🟢 出租中",
  expiring: "🟡 即將到期",
  ended: "⚪ 已結束",
  upcoming: "🔵 尚未起租",
};

// ---------- 繳費期別 ----------

export type PeriodState = "paid" | "partial" | "overdue" | "due" | "future";

export type Period = {
  period: number;
  dueDate: string;
  amount: number;
  paid: number;
  payments: Payment[];
  state: PeriodState;
};

// 從首期繳費日開始，每 cycleMonths 個月一期，排到實際結束日（含）為止
export function buildSchedule(l: Lease, payments: Payment[], today = todayStr()): Period[] {
  const cycle = Math.max(1, Math.round(num(l.cycleMonths)) || 1);
  const first = isDate(l.firstDueDate) ? l.firstDueDate : l.startDate;
  const end = effectiveEnd(l);
  if (!isDate(first) || !isDate(end)) return [];

  const amount = num(l.periodAmount) || num(l.monthlyRent) * cycle;
  const mine = payments.filter(p => p.leaseId === l.id);
  const out: Period[] = [];

  for (let i = 0; i < 240; i++) {
    const due = addMonths(first, i * cycle);
    if (due > end) break;
    const n = i + 1;
    const ps = mine.filter(p => num(p.period) === n);
    const paid = ps.reduce((s, p) => s + num(p.amount), 0);
    let state: PeriodState;
    if (paid >= amount && amount > 0) state = "paid";
    else if (paid > 0) state = due < today ? "overdue" : "partial";
    else if (due < today) state = "overdue";
    else if (daysBetween(today, due) <= 7) state = "due";
    else state = "future";
    out.push({ period: n, dueDate: due, amount, paid, payments: ps, state });
  }

  // 不在排程裡的繳費（例如改過週期）也要看得到：掛在最後
  const known = new Set(out.map(p => p.period));
  const orphans = mine.filter(p => !known.has(num(p.period)));
  if (orphans.length) {
    out.push({
      period: 0,
      dueDate: "",
      amount: 0,
      paid: orphans.reduce((s, p) => s + num(p.amount), 0),
      payments: orphans,
      state: "paid",
    });
  }
  return out;
}

export const PERIOD_LABEL: Record<PeriodState, string> = {
  paid: "✅ 已收",
  partial: "🟠 部分收款",
  overdue: "🔴 逾期",
  due: "🟡 7 天內到期",
  future: "⚪ 未到期",
};

export function overdueCount(l: Lease, payments: Payment[], today = todayStr()) {
  return buildSchedule(l, payments, today).filter(p => p.state === "overdue").length;
}

export const EMPTY_LEASE: Omit<Lease, "id" | "createdAt" | "updatedAt"> = {
  community: "",
  spot: "",
  spotType: "平面汽車位",
  ownerName: "",
  ownerHouse: "",
  tenantName: "",
  tenantPhone: "",
  plate: "",
  tenantRelation: "",
  startDate: "",
  endDate: "",
  terminatedDate: "",
  monthlyRent: "",
  deposit: "",
  cycleMonths: "1",
  periodAmount: "",
  firstDueDate: "",
  collector: "屋主自收",
  remote: "",
  agent: "",
  note: "",
};
