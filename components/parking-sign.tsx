"use client";
// 車位契約簽署共用元件：簽名板、身分證拍照（自動壓縮＋浮水印）、版面小元件
// 用在：/parking/contract/[id]（現場簽名）、/sign/parking/[token]（遠端簽署，公開頁）
import { useEffect, useRef, useState } from "react";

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

export function SignaturePad({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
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

export function PhotoInput({ label, value, onChange }: { label: string; value?: string; onChange: (v: string | undefined) => void }) {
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
      <span className="block text-[11px] text-gray-400 mt-1">
        {value ? <span className="underline text-gray-500">點圖片可重拍　</span> : null}自動加浮水印「{ID_WATERMARK}」
      </span>
    </label>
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
