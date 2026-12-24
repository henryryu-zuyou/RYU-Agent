"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState } from "react";
import { Card, F, Grid, PhotoInput, SignaturePad, inputCls, stampPhoto } from "@/components/parking-sign";
import { RemoteLinks, type RemoteRec } from "@/components/parking-remote-links";
import type { Lease } from "@/lib/parking";
import {
  CONTRACT_CSS,
  PRE_UPLOAD_KEYS,
  LESSEE_FIELD_LABELS,
  contractBodyHtml,
  contractDefaults,
  contractSummary,
  photoWatermark,
  validateContract,
  validateRemoteFields,
  type ContractFields,
  type ContractImageKey,
  type ContractImages,
} from "@/lib/parking-contract";

type ContractRec = { id: string; leaseId: string; signDate: string; pdfUrl: string; folderUrl: string; reuse: string };
type Step = "fill" | "sign" | "done" | "remote";

export default function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [lease, setLease] = useState<Lease | null>(null);
  const [fields, setFields] = useState<ContractFields | null>(null);
  const [images, setImages] = useState<ContractImages>({});
  const [step, setStep] = useState<Step>("fill");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ContractRec | null>(null);
  const [remote, setRemote] = useState<RemoteRec | null>(null);

  useEffect(() => {
    fetch("/api/parking", { cache: "no-store" })
      .then(r => r.json())
      .then(d => {
        if (!d.ok) throw new Error(d.error || "讀取失敗");
        const l: Lease | undefined = d.data.leases.find((x: Lease) => x.id === id);
        if (!l) throw new Error("找不到租約 " + id);
        // 同一筆租約簽過的話，帶入上次的車位地址／付款方式／移交物
        const last = (d.data.contracts as ContractRec[] | undefined)?.filter(c => c.leaseId === id).pop();
        let reuse = {};
        try {
          reuse = last?.reuse ? JSON.parse(last.reuse) : {};
        } catch {}
        setLease(l);
        setFields(contractDefaults(l, reuse));
      })
      .catch(e => setError(e instanceof Error ? e.message : String(e)));
  }, [id]);

  const set = (k: keyof ContractFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFields(f => (f ? { ...f, [k]: e.target.value } : f));

  const setImage = useCallback((k: ContractImageKey, v: string | undefined) => setImages(m => ({ ...m, [k]: v })), []);

  // 留著原始檔：照片可能比地址／車位編號先上傳，文字改了就用原圖重蓋浮水印
  const raws = useRef<Partial<Record<ContractImageKey, File>>>({});
  const setRaw = (k: ContractImageKey, f: File | undefined) => {
    if (f) raws.current[k] = f;
    else delete raws.current[k];
  };
  const wm = fields ? photoWatermark(fields) : "";
  const restamp = useCallback(async () => {
    const entries = Object.entries(raws.current) as [ContractImageKey, File][];
    const done = await Promise.all(entries.map(async ([k, f]) => [k, await stampPhoto(f, wm), f] as const));
    // 處理期間被移除或換掉的照片不算
    return Object.fromEntries(done.filter(([k, , f]) => raws.current[k] === f).map(([k, v]) => [k, v])) as ContractImages;
  }, [wm]);
  useEffect(() => {
    let stale = false;
    const t = setTimeout(async () => {
      const out = await restamp();
      if (!stale && Object.keys(out).length) setImages(m => ({ ...m, ...out }));
    }, 600);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [restamp]);

  if (error && !fields) return <Shell id={id}><p className="text-red-600">{error}</p></Shell>;
  if (!fields || !lease) return <Shell id={id}><p className="text-gray-500">讀取中…</p></Shell>;

  const fieldMissing = validateContract(fields, {
    sigReview: "x", sigLessor: "x", sigLessee: "x", idLessorFront: "x", idLessorBack: "x", idLesseeFront: "x", idLesseeBack: "x",
  }).filter(x => !LESSEE_FIELD_LABELS.includes(x)); // 乙方資料到簽名步驟才必填
  const allMissing = validateContract(fields, images);
  const remoteMissing = validateRemoteFields(fields);
  const { months, periods, cycle } = contractSummary(fields);

  const submit = async () => {
    if (allMissing.length) return setError("還缺：" + allMissing.join("、"));
    setBusy(true);
    setError("");
    try {
      const finalImages = { ...images, ...(await restamp()) };
      const res = await fetch("/api/parking/contract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId: id, fields, images: finalImages }),
      });
      const d = await res.json().catch(() => ({ ok: false, error: "伺服器錯誤（檔案可能太大）" }));
      if (!d.ok) throw new Error(d.error || "儲存失敗");
      setResult(d.data);
      setStep("done");
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const createRemote = async () => {
    if (remoteMissing.length) return setError("還缺：" + remoteMissing.join("、"));
    if (!confirm(`產生遠端簽署連結？\n甲方 ${fields.lessorName}、乙方 ${fields.lesseeName || "（姓名由本人填寫）"} 各一個連結，14 天內有效。\n車位權狀：${images.deedLessor ? "已附上" : "未附"}、存摺：${images.passbookLessor ? "已附上" : "未附"}（產生後不能再補）\n（契約內容以目前填寫的為準，送出後不能再改；要改請作廢後重建）`)) return;
    setBusy(true);
    setError("");
    try {
      const finalImages: ContractImages = { ...images, ...(await restamp()) }; // 確保浮水印是最新的地址與車位編號
      const res = await fetch("/api/parking/remote", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "create", leaseId: id, fields, images: Object.fromEntries(PRE_UPLOAD_KEYS.filter(k => finalImages[k]).map(k => [k, finalImages[k]])) }),
      });
      const d = await res.json().catch(() => ({ ok: false, error: "伺服器錯誤（照片可能太大）" }));
      if (!d.ok) throw new Error(d.error || "建立失敗");
      setRemote(d.data);
      setStep("remote");
      window.scrollTo(0, 0);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  // ---------- 遠端簽署連結已建立 ----------
  if (step === "remote" && remote) {
    return (
      <Shell id={id}>
        <div className="bg-white border border-gray-200 rounded-xl p-5 mb-4">
          <h2 className="text-lg font-bold text-gray-800 mb-1">🔗 遠端簽署連結已建立（{remote.id}）</h2>
          <p className="text-sm text-gray-500 mb-4">
            把連結分別傳給甲乙雙方。連結 {remote.expiresAt} 前有效；雙方都簽完會自動產生契約 PDF，存到「車位契約」資料夾。
            進度可在車位清單 → 這筆租約 → 契約 查看。
          </p>
          <RemoteLinks rec={remote} />
        </div>
        <Link href="/parking" className="block text-center border border-gray-300 bg-white rounded-lg py-3 text-sm">回車位清單</Link>
      </Shell>
    );
  }

  // ---------- 步驟 3：完成 ----------
  if (step === "done" && result) {
    return (
      <Shell id={id}>
        <div className="bg-white border border-gray-200 rounded-xl p-6 text-center">
          <div className="text-4xl mb-2">✅</div>
          <h2 className="text-lg font-bold text-gray-800 mb-1">簽約完成（{result.id}）</h2>
          <p className="text-sm text-gray-500 mb-5">契約 PDF、簽名與證件影像已存到雲端硬碟「車位契約」資料夾。</p>
          <div className="flex flex-col sm:flex-row gap-2 justify-center">
            <a href={result.pdfUrl} target="_blank" rel="noreferrer" className="bg-blue-500 text-white rounded-lg px-4 py-2.5 text-sm font-medium">📄 開啟契約 PDF</a>
            <a href={result.folderUrl} target="_blank" rel="noreferrer" className="border border-gray-300 rounded-lg px-4 py-2.5 text-sm">📁 開啟資料夾</a>
            <Link href="/parking" className="border border-gray-300 rounded-lg px-4 py-2.5 text-sm">回車位清單</Link>
          </div>
        </div>
      </Shell>
    );
  }

  // ---------- 步驟 2：簽名＋身分證 ----------
  if (step === "sign") {
    return (
      <Shell id={id}>
        <style dangerouslySetInnerHTML={{ __html: CONTRACT_CSS }} />
        <p className="text-sm text-gray-600 mb-3">請雙方閱讀契約內容，於下方簽名；身分證照片選填。</p>
        <div className="bg-white border border-gray-200 rounded-xl p-5 mb-5 max-h-[55vh] overflow-y-auto">
          <div dangerouslySetInnerHTML={{ __html: contractBodyHtml(fields, images) }} />
        </div>

        <Card title="乙方（承租人）">
          <div className="mb-4">
            <Grid>
              <F label="姓名" req><input value={fields.lesseeName} onChange={set("lesseeName")} className={inputCls} /></F>
              <F label="身分證字號" req><input value={fields.lesseeId} onChange={set("lesseeId")} autoCapitalize="characters" className={inputCls} /></F>
              <F label="戶籍住址" req><input value={fields.lesseeAddr} onChange={set("lesseeAddr")} className={inputCls} /></F>
              <F label="聯絡電話" req><input value={fields.lesseePhone} onChange={set("lesseePhone")} inputMode="tel" className={inputCls} /></F>
            </Grid>
          </div>
          <SignaturePad label="審閱簽名（契約開頭「乙方簽名」）" value={images.sigReview} onChange={v => setImage("sigReview", v)} />
          <SignaturePad label="立契約書人簽名" value={images.sigLessee} onChange={v => setImage("sigLessee", v)} />
          <div className="grid grid-cols-2 gap-3">
            <PhotoInput label="身分證正面" optional value={images.idLesseeFront} onChange={v => setImage("idLesseeFront", v)} watermark={wm} onRaw={f => setRaw("idLesseeFront", f)} />
            <PhotoInput label="身分證反面" optional value={images.idLesseeBack} onChange={v => setImage("idLesseeBack", v)} watermark={wm} onRaw={f => setRaw("idLesseeBack", f)} />
          </div>
        </Card>

        <Card title="甲方（出租人）">
          <SignaturePad label="立契約書人簽名" value={images.sigLessor} onChange={v => setImage("sigLessor", v)} />
          <div className="grid grid-cols-2 gap-3">
            <PhotoInput label="身分證正面" optional value={images.idLessorFront} onChange={v => setImage("idLessorFront", v)} watermark={wm} onRaw={f => setRaw("idLessorFront", f)} />
            <PhotoInput label="身分證反面" optional value={images.idLessorBack} onChange={v => setImage("idLessorBack", v)} watermark={wm} onRaw={f => setRaw("idLessorBack", f)} />
          </div>
        </Card>

        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        <div className="flex gap-2 sticky bottom-0 bg-gray-50 py-3">
          <button onClick={() => { setError(""); setStep("fill"); window.scrollTo(0, 0); }} className="flex-1 border border-gray-300 bg-white rounded-lg py-3 text-sm">‹ 回上一步改資料</button>
          <button onClick={submit} disabled={busy || allMissing.length > 0} className="flex-[2] bg-blue-500 text-white rounded-lg py-3 text-sm font-medium disabled:opacity-40">
            {busy ? "產生 PDF 中…（約 10～20 秒）" : allMissing.length ? `還缺 ${allMissing.length} 項` : "完成簽約並存檔"}
          </button>
        </div>
      </Shell>
    );
  }

  // ---------- 步驟 1：填寫 ----------
  return (
    <Shell id={id}>
      <p className="text-sm text-gray-600 mb-4">
        已從租約 {lease.id} 帶入資料，請補齊<span className="text-red-500">＊</span>欄位。條文固定不需修改。
      </p>

      <Card title="雙方">
        <Grid>
          <F label="甲方（出租人）姓名" req><input value={fields.lessorName} onChange={set("lessorName")} className={inputCls} /></F>
          <F label="乙方（承租人）姓名"><input value={fields.lesseeName} onChange={set("lesseeName")} className={inputCls} /></F>
          <p className="sm:col-span-2 text-xs text-gray-400 -mb-1">乙方資料都可留空，簽署時由乙方自己填（那時才必填）。甲方的身分證字號、戶籍住址、電話，遠端簽署時也可留空。</p>
          <F label="甲方身分證字號" req><input value={fields.lessorId} onChange={set("lessorId")} autoCapitalize="characters" className={inputCls} /></F>
          <F label="乙方身分證字號"><input value={fields.lesseeId} onChange={set("lesseeId")} autoCapitalize="characters" className={inputCls} /></F>
          <F label="甲方戶籍住址" req><input value={fields.lessorAddr} onChange={set("lessorAddr")} className={inputCls} /></F>
          <F label="乙方戶籍住址"><input value={fields.lesseeAddr} onChange={set("lesseeAddr")} className={inputCls} /></F>
          <F label="甲方電話" req><input value={fields.lessorPhone} onChange={set("lessorPhone")} inputMode="tel" className={inputCls} /></F>
          <F label="乙方電話"><input value={fields.lesseePhone} onChange={set("lesseePhone")} inputMode="tel" className={inputCls} /></F>
        </Grid>
      </Card>

      <Card title="租賃標的">
        <Grid>
          <div className="sm:col-span-2">
            <F label="停車位地址（含樓層）" req hint="例：新北市林口區○○路○號（地下一層）">
              <input value={fields.spotAddress} onChange={set("spotAddress")} className={inputCls} />
            </F>
          </div>
          <F label="車位編號" req><input value={fields.spot} onChange={set("spot")} className={inputCls} /></F>
          <F label="車號" req><input value={fields.plate} onChange={set("plate")} autoCapitalize="characters" className={inputCls} /></F>
          <F label="車位型式">
            <select value={fields.spotKind} onChange={set("spotKind")} className={inputCls}>
              <option value="平面">平面車位</option>
              <option value="機械上層">機械車位（上層）</option>
              <option value="機械下層">機械車位（下層）</option>
            </select>
          </F>
          <F label="適用車種">
            <select value={fields.vehicle} onChange={set("vehicle")} className={inputCls}>
              <option>汽車</option>
              <option>機車</option>
            </select>
          </F>
          <div className="sm:col-span-2">
            <F label="移交物" req hint="例：遙控器 1 個；沒有請填「無」"><input value={fields.handover} onChange={set("handover")} className={inputCls} /></F>
          </div>
        </Grid>
      </Card>

      <Card title="租期與租金">
        <Grid>
          <F label="起租日" req><input type="date" value={fields.startDate} onChange={set("startDate")} className={inputCls} /></F>
          <F label="到期日" req><input type="date" value={fields.endDate} onChange={set("endDate")} className={inputCls} /></F>
          <F label="每期租金" req><input inputMode="numeric" value={fields.periodAmount} onChange={set("periodAmount")} className={inputCls} /></F>
          <F label="幾個月一期" req><input inputMode="numeric" value={fields.cycleMonths} onChange={set("cycleMonths")} className={inputCls} /></F>
          <F label="押金" req><input inputMode="numeric" value={fields.deposit} onChange={set("deposit")} className={inputCls} /></F>
          <F label="審閱日期" req hint="預設簽約日前 3 天"><input type="date" value={fields.reviewDate} onChange={set("reviewDate")} className={inputCls} /></F>
        </Grid>
        <p className="text-xs text-gray-500 mt-2">→ 共 {months || "?"} 個月，每 {cycle} 個月一期，共 {periods || "?"} 期</p>
      </Card>

      <Card title="付款方式">
        <div className="flex gap-2 mb-3">
          {(["轉帳", "現金", "其他"] as const).map(m => (
            <button
              key={m}
              type="button"
              onClick={() => setFields(f => (f ? { ...f, payMethod: m } : f))}
              className={`text-sm rounded-full px-4 py-2 border ${fields.payMethod === m ? "bg-blue-500 text-white border-blue-500" : "bg-white text-gray-600 border-gray-300"}`}
            >
              {m}
            </button>
          ))}
        </div>
        {fields.payMethod === "轉帳" && (
          <Grid>
            <F label="銀行（含代碼）" req hint="例：郵局(700)"><input value={fields.bankName} onChange={set("bankName")} className={inputCls} /></F>
            <F label="帳號" req><input value={fields.bankAccount} onChange={set("bankAccount")} inputMode="numeric" className={inputCls} /></F>
          </Grid>
        )}
        {fields.payMethod === "其他" && (
          <F label="說明" req><input value={fields.payOther} onChange={set("payOther")} className={inputCls} /></F>
        )}
      </Card>

      <Card title="甲方文件">
        <div className="grid grid-cols-2 gap-3">
          <PhotoInput label="甲方身分證正面" optional value={images.idLessorFront} onChange={v => setImage("idLessorFront", v)} watermark={wm} onRaw={f => setRaw("idLessorFront", f)} />
          <PhotoInput label="甲方身分證反面" optional value={images.idLessorBack} onChange={v => setImage("idLessorBack", v)} watermark={wm} onRaw={f => setRaw("idLessorBack", f)} />
          <PhotoInput label="車位權狀" optional value={images.deedLessor} onChange={v => setImage("deedLessor", v)} watermark={wm} onRaw={f => setRaw("deedLessor", f)} />
          <PhotoInput label="存摺封面" optional value={images.passbookLessor} onChange={v => setImage("passbookLessor", v)} watermark={wm} onRaw={f => setRaw("passbookLessor", f)} />
        </div>
        <ul className="text-xs text-gray-500 mt-2 list-disc pl-4 space-y-0.5">
          <li>文件都是選填，沒上傳也能簽約。身分證先上傳，甲方簽署時就不用再拍。</li>
          <li>權狀、存摺會給乙方在簽署時確認，並附在契約 PDF 最後；產生遠端連結後不能再補。</li>
        </ul>
      </Card>

      {fieldMissing.length > 0 && <p className="text-sm text-amber-700 mb-3">現場簽名還缺：{fieldMissing.join("、")}</p>}
      {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
      <div className="sticky bottom-0 bg-gray-50 py-3 flex flex-col sm:flex-row gap-2">
        <button
          onClick={createRemote}
          disabled={busy || remoteMissing.length > 0}
          className="flex-1 border border-blue-500 text-blue-600 bg-white rounded-lg py-3 text-sm font-medium disabled:opacity-40"
        >
          {busy ? "建立中…" : remoteMissing.length ? `遠端簽署還缺 ${remoteMissing.length} 項` : "🔗 產生遠端簽署連結"}
        </button>
        <button
          onClick={() => { setError(""); setStep("sign"); window.scrollTo(0, 0); }}
          disabled={fieldMissing.length > 0}
          className="flex-1 bg-blue-500 text-white rounded-lg py-3 text-sm font-medium disabled:opacity-40"
        >
          現場簽名：預覽契約 ›
        </button>
      </div>
    </Shell>
  );
}

// ---------- 版面 ----------

function Shell({ id, children }: { id: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50 py-6 px-4" style={{ colorScheme: "light", touchAction: "manipulation" }}>
      <div className="mx-auto w-full max-w-3xl">
        <Link href="/parking" className="text-xs text-gray-400 hover:text-gray-600">‹ 車位出租紀錄</Link>
        <h1 className="text-xl font-bold text-gray-800 mb-4">📝 停車位租賃契約（{id}）</h1>
        {children}
      </div>
    </div>
  );
}
