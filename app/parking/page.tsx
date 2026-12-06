"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  CYCLE_PRESETS,
  COLLECTORS,
  EMPTY_LEASE,
  PAY_METHODS,
  PERIOD_LABEL,
  SPOT_TYPES,
  STATUS_LABEL,
  buildSchedule,
  daysBetween,
  effectiveEnd,
  leaseStatus,
  money,
  num,
  todayStr,
  type Lease,
  type LeaseStatus,
  type Payment,
  type Period,
} from "@/lib/parking";
import { RemoteLinks, type RemoteRec } from "@/components/parking-remote-links";

type ContractRec = { id: string; leaseId: string; signDate: string; pdfUrl: string; folderUrl: string };

type Filter = "all" | "active" | "expiring" | "overdue" | "ended";
type LeaseInput = Omit<Lease, "id" | "createdAt" | "updatedAt"> & { id?: string };

async function api(body: Record<string, unknown>) {
  const res = await fetch("/api/parking", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const d = await res.json().catch(() => ({ ok: false, error: "伺服器錯誤" }));
  if (!d.ok) throw new Error(d.error || "操作失敗");
  return d.data;
}

export default function ParkingPage() {
  const [leases, setLeases] = useState<Lease[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [contracts, setContracts] = useState<ContractRec[]>([]);
  const [remotes, setRemotes] = useState<RemoteRec[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<LeaseInput | null>(null);
  const [toast, setToast] = useState("");

  const today = todayStr();

  // 讀取清單（開頁時與「重試」共用）；setState 都在 promise callback 內
  const load = useCallback(() => {
    fetch("/api/parking", { cache: "no-store" })
      .then(r => r.json())
      .then(d => {
        if (!d.ok) throw new Error(d.error || "讀取失敗");
        setLeases(d.data.leases);
        setPayments(d.data.payments);
        setContracts(d.data.contracts || []);
        setRemotes(d.data.remotes || []);
        setError("");
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const remoteAction = async (action: "cancel" | "finalize", r: RemoteRec) => {
    try {
      const res = await fetch("/api/parking/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id: r.id }),
      });
      const d = await res.json();
      if (!d.ok) throw new Error(d.error || "操作失敗");
      flash(action === "cancel" ? `已作廢 ${r.id}` : `契約已產生 ${d.data.id || ""}`);
      load();
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const flash = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(""), 2500);
  };

  // 每筆租約的狀態與逾期期數
  const rows = useMemo(
    () =>
      leases.map(l => {
        const sched = buildSchedule(l, payments, today);
        return {
          lease: l,
          status: leaseStatus(l, today),
          overdue: sched.filter(p => p.state === "overdue").length,
        };
      }),
    [leases, payments, today],
  );

  const counts = useMemo(
    () => ({
      active: rows.filter(r => r.status === "active" || r.status === "expiring").length,
      expiring: rows.filter(r => r.status === "expiring").length,
      overdue: rows.filter(r => r.overdue > 0).length,
      endingThisMonth: rows.filter(r => {
        const end = effectiveEnd(r.lease);
        return end && end.slice(0, 7) === today.slice(0, 7);
      }).length,
    }),
    [rows, today],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rows
      .filter(r => {
        if (filter === "active") return r.status === "active" || r.status === "expiring" || r.status === "upcoming";
        if (filter === "expiring") return r.status === "expiring";
        if (filter === "overdue") return r.overdue > 0;
        if (filter === "ended") return r.status === "ended";
        return true;
      })
      .filter(r => {
        if (!q) return true;
        const l = r.lease;
        return [l.id, l.community, l.spot, l.ownerName, l.ownerHouse, l.tenantName, l.tenantPhone, l.plate, l.agent]
          .join(" ")
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => {
        // 逾期最上面，再來即將到期，已結束最下面
        const rank = (r: typeof a) => (r.overdue ? 0 : r.status === "expiring" ? 1 : r.status === "ended" ? 3 : 2);
        return rank(a) - rank(b) || a.lease.id.localeCompare(b.lease.id);
      });
  }, [rows, query, filter]);

  const selected = leases.find(l => l.id === selectedId) || null;

  const saveLease = async (input: LeaseInput) => {
    if (input.id) {
      const updated: Lease = await api({ action: "updateLease", lease: input });
      setLeases(ls => ls.map(l => (l.id === updated.id ? updated : l)));
      flash("已更新 " + updated.id);
    } else {
      const created: Lease = await api({ action: "createLease", lease: input });
      setLeases(ls => [...ls, created]);
      setSelectedId(created.id);
      flash("已新增 " + created.id);
    }
    setEditing(null);
  };

  const deleteLease = async (l: Lease) => {
    if (!confirm(`確定刪除 ${l.id}（${l.community} ${l.spot}／${l.tenantName}）？\n\n這筆租約和它的繳費紀錄會從清單移除，但試算表「異動紀錄」會保留完整內容。`)) return;
    try {
      await api({ action: "deleteLease", id: l.id });
      setLeases(ls => ls.filter(x => x.id !== l.id));
      setPayments(ps => ps.filter(p => p.leaseId !== l.id));
      setSelectedId(null);
      flash("已刪除 " + l.id);
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  const addPayment = async (p: Omit<Payment, "id" | "createdAt">) => {
    const created: Payment = await api({ action: "addPayment", payment: p });
    setPayments(ps => [...ps, created]);
    flash("已登記收款");
  };

  const deletePayment = async (p: Payment) => {
    if (!confirm(`刪除這筆收款？（第 ${p.period} 期 ${money(num(p.amount))}，${p.paidDate}）`)) return;
    try {
      await api({ action: "deletePayment", id: p.id });
      setPayments(ps => ps.filter(x => x.id !== p.id));
      flash("已刪除收款紀錄");
    } catch (e) {
      alert(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-4" style={{ colorScheme: "light", touchAction: "manipulation" }}>
      <div className="mx-auto w-full max-w-4xl">
        <div className="flex items-center justify-between mb-6 gap-3">
          <div>
            <Link href="/" className="text-xs text-gray-400 hover:text-gray-600">‹ 工作助手</Link>
            <h1 className="text-2xl font-bold text-gray-800">🚗 車位出租紀錄</h1>
          </div>
          <button
            onClick={() => setEditing({ ...EMPTY_LEASE })}
            className="shrink-0 bg-blue-500 hover:bg-blue-600 text-white text-sm font-medium rounded-lg px-4 py-2"
          >
            ＋ 新增租約
          </button>
        </div>

        {/* 提醒 */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
          <Stat label="出租中" value={counts.active} onClick={() => setFilter("active")} />
          <Stat label={`${60} 天內到期`} value={counts.expiring} tone="amber" onClick={() => setFilter("expiring")} />
          <Stat label="本月到期" value={counts.endingThisMonth} tone="amber" onClick={() => setFilter("expiring")} />
          <Stat label="有逾期未收" value={counts.overdue} tone="red" onClick={() => setFilter("overdue")} />
        </div>

        {/* 搜尋＋篩選 */}
        <div className="bg-white border border-gray-200 rounded-xl p-3 mb-4 flex flex-col sm:flex-row gap-3">
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="搜尋社區、車位、屋主、承租人、電話、車牌…"
            className="flex-1 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800"
          />
          <div className="flex gap-1 flex-wrap">
            {(
              [
                ["all", "全部"],
                ["active", "出租中"],
                ["expiring", "即將到期"],
                ["overdue", "逾期未收"],
                ["ended", "已結束"],
              ] as [Filter, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                onClick={() => setFilter(k)}
                className={`text-xs rounded-full px-3 py-1.5 border ${
                  filter === k ? "bg-blue-500 text-white border-blue-500" : "bg-white text-gray-600 border-gray-300"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {loading && <p className="text-center text-sm text-gray-500 py-10">讀取中…</p>}
        {error && (
          <div className="bg-red-50 border border-red-200 text-red-700 text-sm rounded-lg p-3 mb-4">
            {error}
            <button onClick={() => { setLoading(true); load(); }} className="ml-3 underline">重試</button>
          </div>
        )}
        {!loading && !error && shown.length === 0 && (
          <p className="text-center text-sm text-gray-500 py-10">
            {leases.length ? "沒有符合條件的租約" : "還沒有任何車位租約，按右上角「新增租約」開始"}
          </p>
        )}

        {/* 清單 */}
        <div className="flex flex-col gap-2">
          {shown.map(({ lease: l, status, overdue }) => (
            <button
              key={l.id}
              onClick={() => setSelectedId(l.id)}
              className="text-left bg-white border border-gray-200 rounded-xl p-4 hover:border-blue-500 transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs text-gray-400">{l.id}</div>
                  <div className="font-semibold text-gray-800 truncate">
                    {l.community}　{l.spot}
                    <span className="ml-2 text-xs font-normal text-gray-500">{l.spotType}</span>
                  </div>
                  <div className="text-sm text-gray-600 mt-0.5">
                    {l.tenantName}
                    {l.plate && <span className="text-gray-400">（{l.plate}）</span>}
                    <span className="text-gray-400">　屋主 {l.ownerName}</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm text-gray-800">{money(num(l.monthlyRent))}/月</div>
                  <div className="text-xs text-gray-500">{l.startDate} ~ {effectiveEnd(l)}</div>
                  <div className="text-xs mt-1">
                    <StatusBadge status={status} end={effectiveEnd(l)} today={today} />
                    {overdue > 0 && <span className="ml-1 text-red-600">🔴 逾期 {overdue} 期</span>}
                  </div>
                </div>
              </div>
            </button>
          ))}
        </div>
      </div>

      {selected && !editing && (
        <Detail
          lease={selected}
          payments={payments}
          contracts={contracts.filter(c => c.leaseId === selected.id)}
          remotes={remotes.filter(r => r.leaseId === selected.id && (r.status === "待簽署" || r.status === "待產生契約"))}
          onRemoteAction={remoteAction}
          today={today}
          onClose={() => setSelectedId(null)}
          onEdit={() => setEditing({ ...selected })}
          onDelete={() => deleteLease(selected)}
          onAddPayment={addPayment}
          onDeletePayment={deletePayment}
        />
      )}

      {editing && <LeaseForm initial={editing} onCancel={() => setEditing(null)} onSave={saveLease} />}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-gray-800 text-white text-sm rounded-lg px-4 py-2 shadow-lg z-50">
          {toast}
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, tone, onClick }: { label: string; value: number; tone?: "amber" | "red"; onClick: () => void }) {
  const color = value && tone === "red" ? "text-red-600" : value && tone === "amber" ? "text-amber-600" : "text-gray-800";
  return (
    <button onClick={onClick} className="bg-white border border-gray-200 rounded-xl p-3 text-left hover:border-blue-500">
      <div className="text-xs text-gray-500">{label}</div>
      <div className={`text-2xl font-bold ${color}`}>{value}</div>
    </button>
  );
}

function StatusBadge({ status, end, today }: { status: LeaseStatus; end: string; today: string }) {
  if (status === "expiring") return <span className="text-amber-600">🟡 剩 {daysBetween(today, end)} 天到期</span>;
  return <span className="text-gray-600">{STATUS_LABEL[status]}</span>;
}

// ---------- 單筆詳情 ----------

function RemoteBox({ r, today, onAction }: { r: RemoteRec; today: string; onAction: (a: "cancel" | "finalize", r: RemoteRec) => Promise<void> }) {
  const [busy, setBusy] = useState("");
  const run = async (a: "cancel" | "finalize") => {
    if (a === "cancel" && !confirm(`作廢遠端簽署 ${r.id}？\n兩個連結會失效，已上傳的簽名與身分證照片會移到垃圾桶。`)) return;
    setBusy(a);
    try {
      await onAction(a, r);
    } finally {
      setBusy("");
    }
  };
  const expired = r.status === "待簽署" && r.expiresAt < today;
  return (
    <div className="mt-3 bg-blue-50 border border-blue-100 rounded-lg p-2.5">
      <div className="flex items-center justify-between gap-2 text-xs mb-2">
        <span className="text-gray-700">
          🔗 遠端簽署 {r.id}　<b className={expired ? "text-red-600" : "text-blue-700"}>{expired ? "連結已過期" : r.status}</b>
          <span className="text-gray-400">　到期 {r.expiresAt}</span>
        </span>
        <span className="flex gap-2">
          {r.status === "待產生契約" && (
            <button onClick={() => run("finalize")} disabled={!!busy} className="text-blue-600 underline disabled:opacity-40">{busy === "finalize" ? "產生中…" : "重新產生契約"}</button>
          )}
          <button onClick={() => run("cancel")} disabled={!!busy} className="text-red-600 underline disabled:opacity-40">{busy === "cancel" ? "作廢中…" : "作廢"}</button>
        </span>
      </div>
      <RemoteLinks rec={r} compact />
    </div>
  );
}

function Detail({
  lease: l,
  payments,
  contracts,
  remotes,
  onRemoteAction,
  today,
  onClose,
  onEdit,
  onDelete,
  onAddPayment,
  onDeletePayment,
}: {
  lease: Lease;
  payments: Payment[];
  contracts: ContractRec[];
  remotes: RemoteRec[];
  onRemoteAction: (action: "cancel" | "finalize", r: RemoteRec) => Promise<void>;
  today: string;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onAddPayment: (p: Omit<Payment, "id" | "createdAt">) => Promise<void>;
  onDeletePayment: (p: Payment) => void;
}) {
  const schedule = useMemo(() => buildSchedule(l, payments, today), [l, payments, today]);
  const [paying, setPaying] = useState<Period | null>(null);
  const totalDue = schedule.filter(p => p.period > 0 && p.dueDate <= today).reduce((s, p) => s + p.amount, 0);
  const totalPaid = schedule.reduce((s, p) => s + p.paid, 0);
  const cycle = num(l.cycleMonths) || 1;

  const info: [string, string][] = [
    ["車位類型", l.spotType],
    ["屋主", l.ownerName + (l.ownerHouse ? `（${l.ownerHouse}）` : "")],
    ["承租人", l.tenantName],
    ["電話", l.tenantPhone],
    ["車牌", l.plate],
    ["本社區房客", l.tenantRelation],
    ["租期", `${l.startDate} ~ ${l.endDate}`],
    ["提前終止日", l.terminatedDate],
    ["月租金", l.monthlyRent && money(num(l.monthlyRent))],
    ["押金", l.deposit && money(num(l.deposit))],
    ["繳費", `每 ${cycle} 個月一期，每期 ${money(num(l.periodAmount) || num(l.monthlyRent) * cycle)}，首期 ${l.firstDueDate || l.startDate}`],
    ["收款方式", l.collector],
    ["遙控器／磁扣", l.remote],
    ["負責業務", l.agent],
    ["備註", l.note],
    ["最後更新", l.updatedAt],
  ];

  return (
    <Modal onClose={onClose}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div>
          <div className="text-xs text-gray-400">{l.id}</div>
          <h2 className="text-lg font-bold text-gray-800">{l.community}　{l.spot}</h2>
          <div className="text-xs mt-1"><StatusBadge status={leaseStatus(l, today)} end={effectiveEnd(l)} today={today} /></div>
        </div>
        <button onClick={onClose} className="text-gray-400 hover:text-gray-600 text-xl leading-none">×</button>
      </div>

      <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-1.5 text-sm mb-5">
        {info.filter(([, v]) => v).map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-gray-500">{k}</dt>
            <dd className="text-gray-800 whitespace-pre-wrap break-words">{v}</dd>
          </div>
        ))}
      </dl>

      <div className="mb-4 border border-gray-200 rounded-lg p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-semibold text-gray-800 text-sm">契約</h3>
          <Link href={`/parking/contract/${l.id}`} className="text-xs bg-emerald-600 text-white rounded px-3 py-1.5">📝 {contracts.length ? "再簽一份（續約）" : "產生契約（現場／遠端簽署）"}</Link>
        </div>
        {remotes.map(r => (
          <RemoteBox key={r.id} r={r} today={today} onAction={onRemoteAction} />
        ))}
        {contracts.length === 0 && remotes.length === 0 && <p className="text-xs text-gray-500 mt-2">尚未簽約</p>}
        {contracts.map(c => (
          <div key={c.id} className="flex items-center justify-between text-xs text-gray-600 mt-2">
            <span>{c.id}　簽約日 {c.signDate}</span>
            <span className="flex gap-3">
              <a href={c.pdfUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">PDF</a>
              <a href={c.folderUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">資料夾</a>
            </span>
          </div>
        ))}
      </div>

      <div className="flex gap-2 mb-6">
        <button onClick={onEdit} className="flex-1 border border-blue-500 text-blue-600 rounded-lg py-2 text-sm font-medium">✏️ 編輯</button>
        <button onClick={onDelete} className="border border-red-300 text-red-600 rounded-lg px-4 py-2 text-sm">🗑 刪除</button>
      </div>

      <div className="flex items-baseline justify-between mb-2">
        <h3 className="font-semibold text-gray-800">繳費期別</h3>
        <span className="text-xs text-gray-500">至今應收 {money(totalDue)}／已收 {money(totalPaid)}</span>
      </div>
      {schedule.length === 0 && <p className="text-sm text-gray-500">請先填起租日、到期日，才能排出期別。</p>}
      <div className="flex flex-col divide-y divide-gray-100 border border-gray-200 rounded-lg">
        {schedule.map(p => (
          <div key={p.period} className="p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <div>
                <span className="font-medium text-gray-800">{p.period ? `第 ${p.period} 期` : "其他收款"}</span>
                {p.dueDate && <span className="ml-2 text-gray-500">{p.dueDate}</span>}
                {p.period > 0 && <span className="ml-2 text-gray-500">{money(p.amount)}</span>}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {p.period > 0 && <span className="text-xs">{PERIOD_LABEL[p.state]}</span>}
                {p.period > 0 && p.state !== "paid" && (
                  <button onClick={() => setPaying(p)} className="text-xs bg-blue-500 text-white rounded px-2 py-1">登記收款</button>
                )}
              </div>
            </div>
            {p.payments.map(x => (
              <div key={x.id} className="flex items-center justify-between text-xs text-gray-500 mt-1 pl-2">
                <span>
                  ↳ {x.paidDate} 收 {money(num(x.amount))}
                  {x.method && `（${x.method}）`}
                  {x.note && `　${x.note}`}
                </span>
                <button onClick={() => onDeletePayment(x)} className="text-gray-400 hover:text-red-600">刪除</button>
              </div>
            ))}
          </div>
        ))}
      </div>

      {paying && (
        <PaymentForm
          lease={l}
          period={paying}
          today={today}
          onCancel={() => setPaying(null)}
          onSave={async p => {
            await onAddPayment(p);
            setPaying(null);
          }}
        />
      )}
    </Modal>
  );
}

function PaymentForm({
  lease,
  period,
  today,
  onCancel,
  onSave,
}: {
  lease: Lease;
  period: Period;
  today: string;
  onCancel: () => void;
  onSave: (p: Omit<Payment, "id" | "createdAt">) => Promise<void>;
}) {
  const [amount, setAmount] = useState(String(Math.max(period.amount - period.paid, 0)));
  const [paidDate, setPaidDate] = useState(today);
  const [method, setMethod] = useState("匯款");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const submit = async () => {
    if (!num(amount) || !paidDate) return setErr("請填金額與收款日");
    setBusy(true);
    setErr("");
    try {
      await onSave({ leaseId: lease.id, period: String(period.period), dueDate: period.dueDate, amount: String(num(amount)), paidDate, method, note });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <div className="mt-4 border border-blue-200 bg-blue-50 rounded-lg p-3 text-sm">
      <div className="font-medium text-gray-800 mb-2">登記第 {period.period} 期收款（應繳 {period.dueDate}）</div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="金額"><input inputMode="numeric" value={amount} onChange={e => setAmount(e.target.value)} className={inputCls} /></Field>
        <Field label="收款日"><input type="date" value={paidDate} onChange={e => setPaidDate(e.target.value)} className={inputCls} /></Field>
        <Field label="方式">
          <select value={method} onChange={e => setMethod(e.target.value)} className={inputCls}>
            {PAY_METHODS.map(m => <option key={m}>{m}</option>)}
          </select>
        </Field>
        <Field label="備註"><input value={note} onChange={e => setNote(e.target.value)} className={inputCls} /></Field>
      </div>
      {err && <p className="text-red-600 text-xs mt-2">{err}</p>}
      <div className="flex gap-2 mt-3">
        <button onClick={onCancel} className="flex-1 border border-gray-300 rounded-lg py-2 bg-white">取消</button>
        <button onClick={submit} disabled={busy} className="flex-1 bg-blue-500 text-white rounded-lg py-2 disabled:opacity-50">
          {busy ? "儲存中…" : "確認收款"}
        </button>
      </div>
    </div>
  );
}

// ---------- 新增／編輯表單 ----------

const inputCls = "w-full border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-800 bg-white";

function Field({ label, required, hint, children }: { label: string; required?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs text-gray-600 mb-1">
        {label}
        {required && <span className="text-red-500"> *</span>}
        {hint && <span className="text-gray-400">　{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function LeaseForm({ initial, onCancel, onSave }: { initial: LeaseInput; onCancel: () => void; onSave: (l: LeaseInput) => Promise<void> }) {
  // 每期金額若等於「月租 × 週期」視為自動計算，表單上留空；之後改月租會跟著變
  const [f, setF] = useState<LeaseInput>(() => {
    const c = Math.max(1, Math.round(num(initial.cycleMonths)) || 1);
    return num(initial.periodAmount) === num(initial.monthlyRent) * c ? { ...initial, periodAmount: "" } : initial;
  });
  const [customCycle, setCustomCycle] = useState(!CYCLE_PRESETS.includes(num(initial.cycleMonths) || 1));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const set = (k: keyof LeaseInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF(prev => ({ ...prev, [k]: e.target.value }));

  const cycle = Math.max(1, Math.round(num(f.cycleMonths)) || 1);
  const suggestedAmount = num(f.monthlyRent) * cycle;

  const submit = async () => {
    const missing = (
      [
        ["community", "社區／地址"],
        ["spot", "車位編號"],
        ["ownerName", "屋主姓名"],
        ["tenantName", "承租人姓名"],
        ["startDate", "起租日"],
        ["endDate", "到期日"],
        ["monthlyRent", "月租金"],
      ] as [keyof LeaseInput, string][]
    ).filter(([k]) => !String(f[k] || "").trim());
    if (missing.length) return setErr("請填：" + missing.map(m => m[1]).join("、"));
    if (f.endDate < f.startDate) return setErr("到期日不能早於起租日");
    setBusy(true);
    setErr("");
    try {
      await onSave({
        ...f,
        cycleMonths: String(cycle),
        // 每期金額留空（或剛好等於月租 × 週期）＝自動計算，不寫死，改月租時會跟著變
        periodAmount: f.periodAmount && num(f.periodAmount) !== suggestedAmount ? String(num(f.periodAmount)) : "",
        firstDueDate: f.firstDueDate || f.startDate,
        monthlyRent: String(num(f.monthlyRent)),
        deposit: f.deposit ? String(num(f.deposit)) : "",
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onCancel}>
      <h2 className="text-lg font-bold text-gray-800 mb-4">{f.id ? `編輯 ${f.id}` : "新增車位租約"}</h2>

      <Section title="車位">
        <Field label="社區／地址" required><input value={f.community} onChange={set("community")} placeholder="中壢○○社區" className={inputCls} /></Field>
        <Field label="車位編號" required><input value={f.spot} onChange={set("spot")} placeholder="B2-37" className={inputCls} /></Field>
        <Field label="車位類型">
          <select value={f.spotType} onChange={set("spotType")} className={inputCls}>
            {SPOT_TYPES.map(t => <option key={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="遙控器／磁扣"><input value={f.remote} onChange={set("remote")} placeholder="已交 1 個（押金 500）" className={inputCls} /></Field>
      </Section>

      <Section title="屋主">
        <Field label="屋主姓名" required><input value={f.ownerName} onChange={set("ownerName")} className={inputCls} /></Field>
        <Field label="對應房源"><input value={f.ownerHouse} onChange={set("ownerHouse")} placeholder="○○社區 5F-2" className={inputCls} /></Field>
      </Section>

      <Section title="承租人">
        <Field label="姓名" required><input value={f.tenantName} onChange={set("tenantName")} className={inputCls} /></Field>
        <Field label="電話"><input value={f.tenantPhone} onChange={set("tenantPhone")} inputMode="tel" className={inputCls} /></Field>
        <Field label="車牌"><input value={f.plate} onChange={set("plate")} placeholder="ABC-1234" className={inputCls} /></Field>
        <Field label="本社區房客"><input value={f.tenantRelation} onChange={set("tenantRelation")} placeholder="是（5F-3 房客）／否" className={inputCls} /></Field>
      </Section>

      <Section title="租約">
        <Field label="起租日" required><input type="date" value={f.startDate} onChange={set("startDate")} className={inputCls} /></Field>
        <Field label="到期日" required><input type="date" value={f.endDate} onChange={set("endDate")} className={inputCls} /></Field>
        <Field label="月租金" required><input inputMode="numeric" value={f.monthlyRent} onChange={set("monthlyRent")} placeholder="3000" className={inputCls} /></Field>
        <Field label="押金"><input inputMode="numeric" value={f.deposit} onChange={set("deposit")} placeholder="6000" className={inputCls} /></Field>
        <Field label="提前終止日" hint="提早退租才填"><input type="date" value={f.terminatedDate} onChange={set("terminatedDate")} className={inputCls} /></Field>
        <Field label="收款方式">
          <select value={f.collector} onChange={set("collector")} className={inputCls}>
            {COLLECTORS.map(c => <option key={c}>{c}</option>)}
          </select>
        </Field>
      </Section>

      <Section title="繳費頻率">
        <div className="sm:col-span-2">
          <span className="block text-xs text-gray-600 mb-1">繳費週期</span>
          <div className="flex flex-wrap gap-1.5">
            {CYCLE_PRESETS.map(n => (
              <button
                key={n}
                type="button"
                onClick={() => { setCustomCycle(false); setF(p => ({ ...p, cycleMonths: String(n) })); }}
                className={`text-xs rounded-full px-3 py-1.5 border ${
                  !customCycle && cycle === n ? "bg-blue-500 text-white border-blue-500" : "bg-white text-gray-600 border-gray-300"
                }`}
              >
                {n === 1 ? "月繳" : n === 3 ? "季繳" : n === 6 ? "半年繳" : "年繳"}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCustomCycle(true)}
              className={`text-xs rounded-full px-3 py-1.5 border ${customCycle ? "bg-blue-500 text-white border-blue-500" : "bg-white text-gray-600 border-gray-300"}`}
            >
              自訂
            </button>
            {customCycle && (
              <span className="flex items-center gap-1 text-xs text-gray-600">
                每 <input inputMode="numeric" value={f.cycleMonths} onChange={set("cycleMonths")} className="w-14 border border-gray-300 rounded px-2 py-1 text-sm" /> 個月
              </span>
            )}
          </div>
        </div>
        <Field label="每期金額" hint={suggestedAmount ? `留空＝${money(suggestedAmount)}` : "留空＝月租 × 週期"}>
          <input inputMode="numeric" value={f.periodAmount} onChange={set("periodAmount")} placeholder={suggestedAmount ? String(suggestedAmount) : ""} className={inputCls} />
        </Field>
        <Field label="首期繳費日" hint="留空＝起租日">
          <input type="date" value={f.firstDueDate} onChange={set("firstDueDate")} className={inputCls} />
        </Field>
      </Section>

      <Section title="其他">
        <Field label="負責業務"><input value={f.agent} onChange={set("agent")} className={inputCls} /></Field>
        <div className="sm:col-span-2">
          <Field label="備註"><textarea value={f.note} onChange={set("note")} rows={2} className={inputCls} /></Field>
        </div>
      </Section>

      {err && <p className="text-red-600 text-sm mb-3">{err}</p>}
      <div className="flex gap-2 sticky bottom-0 bg-white pt-2">
        <button onClick={onCancel} className="flex-1 border border-gray-300 rounded-lg py-2.5 text-sm">取消</button>
        <button onClick={submit} disabled={busy} className="flex-1 bg-blue-500 text-white rounded-lg py-2.5 text-sm font-medium disabled:opacity-50">
          {busy ? "儲存中…" : "儲存"}
        </button>
      </div>
    </Modal>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="mb-5">
      <legend className="text-sm font-semibold text-gray-700 mb-2">{title}</legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{children}</div>
    </fieldset>
  );
}

function Modal({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 bg-black/40 z-40 flex items-end sm:items-center justify-center" onClick={onClose}>
      <div
        className="bg-white w-full sm:max-w-2xl max-h-[92vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl p-5"
        onClick={e => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}
