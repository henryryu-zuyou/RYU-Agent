"use client";
import Link from "next/link";
import { use, useCallback, useEffect, useRef, useState } from "react";
import type { Lease } from "@/lib/parking";
import {
  CONTRACT_CSS,
  contractBodyHtml,
  contractDefaults,
  contractSummary,
  validateContract,
  type ContractFields,
  type ContractImageKey,
  type ContractImages,
} from "@/lib/parking-contract";

type ContractRec = { id: string; leaseId: string; signDate: string; pdfUrl: string; folderUrl: string; reuse: string };
type Step = "fill" | "sign" | "done";

const inputCls = "w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base text-gray-800 bg-white";

export default function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [lease, setLease] = useState<Lease | null>(null);
  const [fields, setFields] = useState<ContractFields | null>(null);
  const [images, setImages] = useState<ContractImages>({});
  const [step, setStep] = useState<Step>("fill");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ContractRec | null>(null);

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

  if (error && !fields) return <Shell id={id}><p className="text-red-600">{error}</p></Shell>;
  if (!fields || !lease) return <Shell id={id}><p className="text-gray-500">讀取中…</p></Shell>;

  const fieldMissing = validateContract(fields, {
    sigReview: "x", sigLessor: "x", sigLessee: "x", idLessorFront: "x", idLessorBack: "x", idLesseeFront: "x", idLesseeBack: "x",
  });
  const allMissing = validateContract(fields, images);
  const { months, periods, cycle } = contractSummary(fields);

  const submit = async () => {
    if (allMissing.length) return setError("還缺：" + allMissing.join("、"));
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/parking/contract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ leaseId: id, fields, images }),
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

  // ---------- 步驟 3：完成 ----------
  if (step === "done" && result) {
    return (
      <Shell id={id}>
        <div className="bg-white border border-gray-200 rounded-xl p-6 text-center">
          <div className="text-4xl mb-2">✅</div>
          <h2 className="text-lg font-bold text-gray-800 mb-1">簽約完成（{result.id}）</h2>
          <p className="text-sm text-gray-500 mb-5">契約 PDF、簽名與身分證影像已存到雲端硬碟「車位契約」資料夾。</p>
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
        <p className="text-sm text-gray-600 mb-3">請雙方閱讀契約內容，於下方簽名並拍攝身分證。</p>
        <div className="bg-white border border-gray-200 rounded-xl p-5 mb-5 max-h-[55vh] overflow-y-auto">
          <div dangerouslySetInnerHTML={{ __html: contractBodyHtml(fields, images) }} />
        </div>

        <Card title="乙方（承租人）">
          <SignaturePad label="審閱簽名（契約開頭「乙方簽名」）" value={images.sigReview} onChange={v => setImage("sigReview", v)} />
          <SignaturePad label="立契約書人簽名" value={images.sigLessee} onChange={v => setImage("sigLessee", v)} />
          <div className="grid grid-cols-2 gap-3">
            <PhotoInput label="身分證正面" value={images.idLesseeFront} onChange={v => setImage("idLesseeFront", v)} />
            <PhotoInput label="身分證反面" value={images.idLesseeBack} onChange={v => setImage("idLesseeBack", v)} />
          </div>
        </Card>

        <Card title="甲方（出租人）">
          <SignaturePad label="立契約書人簽名" value={images.sigLessor} onChange={v => setImage("sigLessor", v)} />
          <div className="grid grid-cols-2 gap-3">
            <PhotoInput label="身分證正面" value={images.idLessorFront} onChange={v => setImage("idLessorFront", v)} />
            <PhotoInput label="身分證反面" value={images.idLessorBack} onChange={v => setImage("idLessorBack", v)} />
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
          <F label="乙方（承租人）姓名" req><input value={fields.lesseeName} onChange={set("lesseeName")} className={inputCls} /></F>
          <F label="甲方身分證字號" req><input value={fields.lessorId} onChange={set("lessorId")} autoCapitalize="characters" className={inputCls} /></F>
          <F label="乙方身分證字號" req><input value={fields.lesseeId} onChange={set("lesseeId")} autoCapitalize="characters" className={inputCls} /></F>
          <F label="甲方戶籍住址" req><input value={fields.lessorAddr} onChange={set("lessorAddr")} className={inputCls} /></F>
          <F label="乙方戶籍住址" req><input value={fields.lesseeAddr} onChange={set("lesseeAddr")} className={inputCls} /></F>
          <F label="甲方電話" req><input value={fields.lessorPhone} onChange={set("lessorPhone")} inputMode="tel" className={inputCls} /></F>
          <F label="乙方電話" req><input value={fields.lesseePhone} onChange={set("lesseePhone")} inputMode="tel" className={inputCls} /></F>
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

      {fieldMissing.length > 0 && <p className="text-sm text-amber-700 mb-3">還缺：{fieldMissing.join("、")}</p>}
      <div className="sticky bottom-0 bg-gray-50 py-3">
        <button
          onClick={() => { setError(""); setStep("sign"); window.scrollTo(0, 0); }}
          disabled={fieldMissing.length > 0}
          className="w-full bg-blue-500 text-white rounded-lg py-3 text-sm font-medium disabled:opacity-40"
        >
          下一步：預覽契約、簽名 ›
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

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
      <h2 className="text-sm font-semibold text-gray-700 mb-3">{title}</h2>
      {children}
    </section>
  );
}

function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{children}</div>;
}

function F({ label, req, hint, children }: { label: string; req?: boolean; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs text-gray-600 mb-1">
        {label}
        {req && <span className="text-red-500"> ＊</span>}
        {hint && <span className="text-gray-400">　{hint}</span>}
      </span>
      {children}
    </label>
  );
}

// ---------- 簽名板（手指／觸控筆／滑鼠） ----------

function SignaturePad({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const inked = useRef(false);

  // 依實際寬度設定畫布解析度（高 DPI 螢幕不糊）
  useEffect(() => {
    const c = canvasRef.current!;
    const resize = () => {
      const r = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      c.width = r.width * dpr;
      c.height = r.height * dpr;
      const ctx = c.getContext("2d")!;
      ctx.scale(dpr, dpr);
      ctx.lineWidth = 2.6;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = "#111";
    };
    resize();
  }, []);

  const pos = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const down = (e: React.PointerEvent) => {
    canvasRef.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
  };
  const move = (e: React.PointerEvent) => {
    if (!drawing.current || !last.current) return;
    const p = pos(e);
    const ctx = canvasRef.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.moveTo(last.current.x, last.current.y);
    ctx.lineTo(p.x, p.y);
    ctx.stroke();
    last.current = p;
    inked.current = true;
  };
  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    last.current = null;
    if (inked.current) onChange(trimmedPng(canvasRef.current!));
  };
  const clear = () => {
    const c = canvasRef.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    inked.current = false;
    onChange(undefined);
  };

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-gray-600">{label}<span className="text-red-500"> ＊</span>{value && <span className="text-emerald-600">　✓ 已簽</span>}</span>
        <button type="button" onClick={clear} className="text-xs text-gray-500 underline">清除重簽</button>
      </div>
      <canvas
        ref={canvasRef}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="w-full h-40 bg-white border-2 border-dashed border-gray-300 rounded-lg"
        style={{ touchAction: "none" }}
      />
    </div>
  );
}

// 裁掉空白，輸出透明背景 PNG（契約上比較好看、檔案也小）
function trimmedPng(c: HTMLCanvasElement): string {
  const ctx = c.getContext("2d")!;
  const { width, height } = c;
  const data = ctx.getImageData(0, 0, width, height).data;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < 0) return c.toDataURL("image/png");
  const pad = 8;
  minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
  maxX = Math.min(width - 1, maxX + pad); maxY = Math.min(height - 1, maxY + pad);
  const w = maxX - minX + 1, h = maxY - minY + 1;
  // 最高 160px，避免 PDF 太大
  const scale = Math.min(1, 160 / h);
  const out = document.createElement("canvas");
  out.width = Math.round(w * scale);
  out.height = Math.round(h * scale);
  out.getContext("2d")!.drawImage(c, minX, minY, w, h, 0, 0, out.width, out.height);
  return out.toDataURL("image/png");
}

// ---------- 身分證拍照／上傳（自動壓縮） ----------

function PhotoInput({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
  const [busy, setBusy] = useState(false);
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      onChange(await compressImage(file, 1400, 0.8));
    } catch {
      alert("這張照片讀不出來，請換一張或改用拍照");
    } finally {
      setBusy(false);
    }
  };
  return (
    <label className="block cursor-pointer">
      <span className="block text-xs text-gray-600 mb-1">{label}<span className="text-red-500"> ＊</span></span>
      <div className="aspect-[1.58] bg-white border-2 border-dashed border-gray-300 rounded-lg flex items-center justify-center overflow-hidden">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt={label} className="w-full h-full object-contain" />
        ) : (
          <span className="text-sm text-gray-400">{busy ? "處理中…" : "📷 拍照或選擇照片"}</span>
        )}
      </div>
      <input type="file" accept="image/*" onChange={onFile} className="hidden" />
      {value && <span className="block text-xs text-gray-500 mt-1 underline">點圖片可重拍</span>}
    </label>
  );
}

function compressImage(file: File, maxDim: number, quality: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      const ctx = c.getContext("2d")!;
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("load"));
    };
    img.src = url;
  });
}
