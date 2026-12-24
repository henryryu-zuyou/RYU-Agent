"use client";
// 車位契約簽署共用元件：簽名板、身分證拍照（自動壓縮＋浮水印）、版面小元件
// 用在：/parking/contract/[id]（現場簽名）、/sign/parking/[token]（遠端簽署，公開頁）
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export const ID_WATERMARK = "限車位租賃契約書使用";

export const inputCls = "w-full border border-gray-300 rounded-lg px-3 py-2.5 text-base text-gray-800 bg-white";

export function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
      <h2 className="text-sm font-semibold text-gray-700 mb-3">{title}</h2>
      {children}
    </section>
  );
}

export function Grid({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">{children}</div>;
}

export function F({ label, req, hint, children }: { label: string; req?: boolean; hint?: string; children: React.ReactNode }) {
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
// 頁面上只顯示預覽；點一下開全螢幕簽名。手機直拿時把簽名區轉 90 度，橫著簽比較寬。
// 防長按：canvas 擋掉 touchstart 預設動作＋整個簽名層 user-select:none，
// 避免 iOS 在兩筆之間觸發「拷貝／搜尋」選字選單。

const noSelect: React.CSSProperties = { userSelect: "none", WebkitUserSelect: "none", WebkitTouchCallout: "none" };

export function SignaturePad({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-4" style={noSelect}>
      <div className="flex items-center justify-between mb-1">
        <span className="text-xs text-gray-600">{label}<span className="text-red-500"> ＊</span>{value && <span className="text-emerald-600">　✓ 已簽</span>}</span>
        {value && <button type="button" onClick={() => onChange(undefined)} className="text-xs text-gray-500 underline">清除</button>}
      </div>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="w-full h-28 bg-white border-2 border-dashed border-gray-300 rounded-lg flex items-center justify-center overflow-hidden"
        style={{ touchAction: "manipulation" }}
      >
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt={label} className="max-h-full max-w-full object-contain p-2" draggable={false} />
        ) : (
          <span className="text-sm text-gray-400">✍️ 點這裡簽名（會放大成全螢幕）</span>
        )}
      </button>
      {value && <span className="block text-[11px] text-gray-400 mt-1">點簽名可重簽</span>}
      {open && <FullscreenSign label={label} onCancel={() => setOpen(false)} onDone={v => { onChange(v); setOpen(false); }} />}
    </div>
  );
}

function FullscreenSign({ label, onCancel, onDone }: { label: string; onCancel: () => void; onDone: (v: string) => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const last = useRef<{ x: number; y: number } | null>(null);
  const [inked, setInked] = useState(false);
  const [vp, setVp] = useState<{ w: number; h: number } | null>(null);

  // 視窗大小（直拿時要轉向）；鎖住背景捲動
  useEffect(() => {
    const upd = () => setVp({ w: window.innerWidth, h: window.innerHeight });
    upd();
    window.addEventListener("resize", upd);
    const html = document.documentElement;
    const prev = [document.body.style.overflow, html.style.overflow];
    document.body.style.overflow = "hidden";
    html.style.overflow = "hidden";
    // Android 能鎖橫向就鎖（iOS 不支援，靠 CSS 旋轉）
    const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
    const orient = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    if (el.requestFullscreen && orient?.lock) {
      el.requestFullscreen().then(() => orient.lock!("landscape")).catch(() => {});
    }
    return () => {
      window.removeEventListener("resize", upd);
      document.body.style.overflow = prev[0];
      html.style.overflow = prev[1];
      try { orient?.unlock?.(); } catch {}
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    };
  }, []);

  const rotated = !!vp && vp.h > vp.w;

  // 畫布解析度跟著實際大小（offsetWidth 是旋轉前的尺寸）
  useEffect(() => {
    const c = canvasRef.current;
    if (!c || !vp) return;
    const dpr = window.devicePixelRatio || 1;
    const w = c.offsetWidth, h = c.offsetHeight;
    c.width = w * dpr;
    c.height = h * dpr;
    const ctx = c.getContext("2d")!;
    ctx.scale(dpr, dpr);
    ctx.lineWidth = Math.max(3, Math.min(w, h) / 70);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "#111";
    setInked(false);
  }, [vp?.w, vp?.h]); // eslint-disable-line react-hooks/exhaustive-deps

  // 擋掉 iOS 長按選字／放大鏡（要用非 passive 監聽才擋得住）
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const stop = (e: Event) => e.preventDefault();
    c.addEventListener("touchstart", stop, { passive: false });
    c.addEventListener("touchmove", stop, { passive: false });
    return () => {
      c.removeEventListener("touchstart", stop);
      c.removeEventListener("touchmove", stop);
    };
  }, [vp]);

  // 螢幕座標 → 畫布座標（旋轉 90 度時要換軸）
  const pos = (e: React.PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const rx = e.clientX - r.left, ry = e.clientY - r.top;
    return rotated ? { x: ry, y: r.width - rx } : { x: rx, y: ry };
  };
  const down = (e: React.PointerEvent) => {
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    canvasRef.current!.setPointerCapture(e.pointerId);
    drawing.current = true;
    last.current = pos(e);
    // 點一下也留一個點
    const ctx = canvasRef.current!.getContext("2d")!;
    ctx.beginPath();
    ctx.arc(last.current.x, last.current.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = "#111";
    ctx.fill();
    setInked(true);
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
  };
  const up = () => {
    drawing.current = false;
    last.current = null;
  };
  const clear = () => {
    const c = canvasRef.current!;
    c.getContext("2d")!.clearRect(0, 0, c.width, c.height);
    setInked(false);
  };

  if (!vp) return null;
  const stageW = rotated ? vp.h : vp.w;
  const stageH = rotated ? vp.w : vp.h;
  const stage: React.CSSProperties = {
    position: "fixed", top: 0, left: 0, width: stageW, height: stageH,
    transformOrigin: "top left",
    transform: rotated ? `translateX(${vp.w}px) rotate(90deg)` : undefined,
    ...noSelect,
  };

  return createPortal(
    <div className="fixed inset-0 z-[1000] bg-gray-100" style={{ ...noSelect, touchAction: "none" }} onContextMenu={e => e.preventDefault()}>
      <div style={stage} className="flex flex-col p-3 gap-2">
        <div className="flex items-center justify-between text-sm text-gray-700">
          <span className="font-semibold">{label}</span>
          <span className="text-xs text-gray-400">{rotated ? "請把手機橫過來簽" : "在白色框內簽名"}</span>
        </div>
        <canvas
          ref={canvasRef}
          onPointerDown={down}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
          className="flex-1 w-full min-h-0 bg-white border-2 border-dashed border-gray-300 rounded-lg"
          style={{ touchAction: "none", ...noSelect }}
        />
        <div className="flex gap-2">
          <button type="button" onClick={onCancel} className="px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-700 text-sm">取消</button>
          <button type="button" onClick={clear} className="px-4 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-700 text-sm">清除重簽</button>
          <button
            type="button"
            disabled={!inked}
            onClick={() => onDone(trimmedPng(canvasRef.current!))}
            className="flex-1 py-2.5 rounded-lg bg-blue-600 text-white text-sm font-semibold disabled:bg-blue-300"
          >
            完成
          </button>
        </div>
      </div>
    </div>,
    document.body,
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

// ---------- 身分證／權狀拍照上傳（自動壓縮） ----------

// optional：選填，不顯示＊，上傳後可移除
export function PhotoInput({ label, value, onChange, optional }: { label: string; value?: string; onChange: (v: string | undefined) => void; optional?: boolean }) {
  const [busy, setBusy] = useState(false);
  const onFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      onChange(await compressImage(file, 1400, 0.8, ID_WATERMARK));
    } catch {
      alert("這張照片讀不出來，請換一張或改用拍照");
    } finally {
      setBusy(false);
    }
  };
  const input = (
    <label className="block cursor-pointer">
      <span className="block text-xs text-gray-600 mb-1">
        {label}{optional ? <span className="text-gray-400">（選填）</span> : <span className="text-red-500"> ＊</span>}
      </span>
      <div className="aspect-[1.58] bg-white border-2 border-dashed border-gray-300 rounded-lg flex items-center justify-center overflow-hidden">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={value} alt={label} className="w-full h-full object-contain" />
        ) : (
          <span className="text-sm text-gray-400">{busy ? "處理中…" : "📷 拍照或選擇照片"}</span>
        )}
      </div>
      <input type="file" accept="image/*" onChange={onFile} className="hidden" />
      <span className="block text-[11px] text-gray-400 mt-1">
        {value ? <span className="underline text-gray-500">點圖片可重拍　</span> : null}自動加浮水印「{ID_WATERMARK}」
      </span>
    </label>
  );
  if (!optional) return input;
  return (
    <div>
      {input}
      {value && <button type="button" onClick={() => onChange(undefined)} className="text-xs text-gray-500 underline py-1">移除照片</button>}
    </div>
  );
}

export function compressImage(file: File, maxDim: number, quality: number, watermark?: string): Promise<string> {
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
      if (watermark) drawWatermark(ctx, c.width, c.height, watermark);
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

// 斜向平鋪浮水印：半透明紅字＋白邊，深淺底色都看得到；鋪滿整張避免被裁掉
export function drawWatermark(ctx: CanvasRenderingContext2D, w: number, h: number, text: string) {
  const size = Math.max(16, Math.round(Math.min(w, h) / 9));
  ctx.save();
  ctx.font = `bold ${size}px "PingFang TC","Noto Sans TC","Microsoft JhengHei",sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.lineWidth = Math.max(1, size / 14);
  ctx.strokeStyle = "rgba(255,255,255,0.45)";
  ctx.fillStyle = "rgba(220,30,30,0.38)";
  ctx.translate(w / 2, h / 2);
  ctx.rotate(-Math.PI / 7);
  const tw = ctx.measureText(text).width;
  const stepX = tw + size * 2;
  const stepY = size * 3;
  const reach = Math.hypot(w, h);
  let row = 0;
  for (let y = -reach; y <= reach; y += stepY, row++) {
    const offset = row % 2 ? stepX / 2 : 0;
    for (let x = -reach - offset; x <= reach; x += stepX) {
      ctx.strokeText(text, x, y);
      ctx.fillText(text, x, y);
    }
  }
  ctx.restore();
}
