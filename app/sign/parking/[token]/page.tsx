"use client";
import { use, useCallback, useEffect, useState } from "react";
import { Card, F, Grid, PhotoInput, SignaturePad, inputCls } from "@/components/parking-sign";
import {
  CONTRACT_CSS,
  OPTIONAL_IMAGES,
  ROLE_IMAGE_KEYS,
  ROLE_LABEL,
  applyParty,
  contractBodyHtml,
  photoWatermark,
  validateParty,
  type ContractFields,
  type ContractImageKey,
  type ContractImages,
  type PartyInfo,
  type SignAudit,
  type SignRole,
} from "@/lib/parking-contract";

// 遠端簽署（公開頁，不需登入）：甲方或乙方憑專屬連結閱讀契約、填個資、簽名、上傳身分證（選填）
type Data = {
  role: SignRole;
  status: string;
  expired: boolean;
  expiresAt: string;
  mySignedAt: string;
  otherSignedAt: string;
  contractId: string;
  fields: ContractFields;
  myInfo: PartyInfo;
  audit: SignAudit;
  attachments: ContractImages; // 甲方身分證、權狀、存摺（管理端建立連結時上傳）
  uploaded: ContractImageKey[]; // 管理端已先上傳的文件，不用再拍
};

export default function RemoteSignPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [data, setData] = useState<Data | null>(null);
  const [loadError, setLoadError] = useState("");
  const [info, setInfo] = useState<PartyInfo>({ id: "", addr: "", phone: "" });
  const [images, setImages] = useState<ContractImages>({});
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(() => {
    fetch(`/api/sign/parking/${encodeURIComponent(token)}`, { cache: "no-store" })
      .then(r => r.json())
      .then(d => {
        if (!d.ok) throw new Error(d.error || "讀取失敗");
        setData(d.data);
        setInfo(d.data.myInfo);
      })
      .catch(e => setLoadError(e instanceof Error ? e.message : String(e)));
  }, [token]);
  useEffect(load, [load]);

  const setImage = useCallback((k: ContractImageKey, v: string | undefined) => setImages(m => ({ ...m, [k]: v })), []);

  if (loadError) return <Shell><Notice icon="⚠️" title="無法開啟這份契約" text={loadError + "。請聯絡承辦人確認連結。"} /></Shell>;
  if (!data) return <Shell><p className="text-gray-500 text-sm">讀取中…</p></Shell>;

  const { role, fields } = data;
  // 管理端沒填乙方姓名 → 由乙方自己填
  const askName = role === "lessee" && !fields.lesseeName.trim();
  const name = role === "lessor" ? fields.lessorName : fields.lesseeName;
  const pdfLink = `/api/sign/parking/${encodeURIComponent(token)}/pdf`;

  if (data.status === "已作廢") return <Shell><Notice icon="🚫" title="這份契約已取消" text="承辦人已取消這次簽署，如有疑問請聯絡承辦人。" /></Shell>;
  if (data.status === "已完成") {
    return (
      <Shell>
        <Notice icon="✅" title="雙方皆已簽署，契約成立" text={`契約編號 ${data.contractId}。您可以下載契約 PDF 留存（30 天內有效）。`}>
          <a href={pdfLink} target="_blank" rel="noreferrer" className="inline-block mt-4 bg-blue-500 text-white rounded-lg px-5 py-2.5 text-sm font-medium">📄 下載契約 PDF</a>
        </Notice>
      </Shell>
    );
  }
  if (data.mySignedAt) {
    return (
      <Shell>
        <Notice
          icon="✅"
          title="您已完成簽署"
          text={
            data.status === "待產生契約"
              ? "雙方都已簽署，契約正在產生中，承辦人完成後會通知您。"
              : `簽署時間 ${data.mySignedAt}。等待${role === "lessor" ? "乙方（承租人）" : "甲方（出租人）"}簽署，完成後再開這個連結即可下載契約。`
          }
        >
          {role === "lessor" && data.status === "待簽署" && !data.expired && (
            <div className="mt-5 border-t border-gray-100 pt-4">
              <p className="text-sm font-semibold text-gray-700">乙方想簽紙本？</p>
              <p className="text-sm text-gray-500 mt-1">下載已有您簽名的契約，印 2 份給乙方簽名、填寫資料（身分證影本可貼可不貼），雙方各留一份。</p>
              <a href={pdfLink + "?paper=1"} target="_blank" rel="noreferrer" className="inline-block mt-3 bg-blue-500 text-white rounded-lg px-5 py-2.5 text-sm font-medium">📄 下載 PDF</a>
              <p className="text-xs text-gray-400 mt-2">產生約需 10～30 秒，請在新分頁稍候。</p>
            </div>
          )}
        </Notice>
      </Shell>
    );
  }
  if (data.expired) return <Shell><Notice icon="⌛" title="連結已過期" text={`這個連結的簽署期限是 ${data.expiresAt}，請聯絡承辦人重新產生。`} /></Shell>;

  const signName = askName ? (info.name || "").trim() : name;
  const preview = applyParty(askName ? { ...fields, lesseeName: signName } : fields, role, info);
  const needImages = ROLE_IMAGE_KEYS[role].filter(k => !data.uploaded.includes(k));
  const idKeys = needImages.filter(k => k.startsWith("id")); // 還沒上傳的身分證（選填）
  const missing = [
    ...(signName ? [] : ["姓名"]),
    ...validateParty(info),
    ...needImages.filter(k => !images[k] && !OPTIONAL_IMAGES.includes(k)).map(k => IMAGE_NAME[k]),
    ...(agree ? [] : ["勾選同意"]),
  ];

  const submit = async () => {
    if (missing.length) return setError("還缺：" + missing.join("、"));
    setBusy(true);
    setError("");
    try {
      const res = await fetch(`/api/sign/parking/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role, info, images, agree }),
      });
      const d = await res.json().catch(() => ({ ok: false, error: "伺服器錯誤（照片可能太大）" }));
      if (!d.ok) throw new Error(d.error || "送出失敗");
      window.scrollTo(0, 0);
      setData(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Shell>
      <style dangerouslySetInnerHTML={{ __html: CONTRACT_CSS }} />
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-4 text-sm text-blue-900">
        {name && <b>{name} </b>}您好，這是 <b>{fields.spotAddress} {fields.spot}</b> 的停車位租賃契約，您是<b>{ROLE_LABEL[role]}</b>。
        <br />請閱讀契約全文，填寫資料並簽名，於 <b>{data.expiresAt}</b> 前完成。
        {data.otherSignedAt && <><br /><span className="text-emerald-700">✓ 對方已於 {data.otherSignedAt} 簽署</span></>}
      </div>

      <Card title="① 契約內容（請完整閱讀）">
        <div className="max-h-[60vh] overflow-y-auto border border-gray-100 rounded-lg p-3">
          <div dangerouslySetInnerHTML={{ __html: contractBodyHtml(preview, { ...images, ...data.attachments }, data.audit) }} />
        </div>
        <p className="text-xs text-gray-400 mt-2">您填寫的資料與簽名會即時顯示在上方契約中。對方身分證字號已部分遮蔽。</p>
        {(["deedLessor", "passbookLessor"] as const).map(k => data.attachments[k] && (
          <div key={k} className="mt-4">
            <p className="text-sm font-semibold text-gray-700 mb-2">附件：{IMAGE_NAME[k]}影本（請確認）</p>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={data.attachments[k]} alt={IMAGE_NAME[k] + "影本"} className="w-full max-w-md border border-gray-200 rounded-lg" />
          </div>
        ))}
      </Card>

      <Card title={`② ${ROLE_LABEL[role]}資料`}>
        <Grid>
          {askName ? (
            <F label="姓名" req><input value={info.name || ""} onChange={e => setInfo(i => ({ ...i, name: e.target.value }))} maxLength={50} className={inputCls} /></F>
          ) : (
            <F label="姓名"><input value={name} disabled className={inputCls + " bg-gray-100 text-gray-500"} /></F>
          )}
          <F label="身分證字號" req>
            <input value={info.id} onChange={e => setInfo(i => ({ ...i, id: e.target.value.toUpperCase() }))} autoCapitalize="characters" maxLength={10} className={inputCls} />
          </F>
          <div className="sm:col-span-2">
            <F label="戶籍住址" req><input value={info.addr} onChange={e => setInfo(i => ({ ...i, addr: e.target.value }))} className={inputCls} /></F>
          </div>
          <F label="聯絡電話" req><input value={info.phone} onChange={e => setInfo(i => ({ ...i, phone: e.target.value }))} inputMode="tel" className={inputCls} /></F>
        </Grid>
        {!askName && <p className="text-xs text-gray-400 mt-2">姓名有誤請聯絡承辦人修改。</p>}
      </Card>

      <Card title="③ 簽名">
        {role === "lessee" && (
          <SignaturePad label="審閱簽名（契約開頭「乙方簽名」）" value={images.sigReview} onChange={v => setImage("sigReview", v)} />
        )}
        {role === "lessee" ? (
          <SignaturePad label="立契約書人簽名" value={images.sigLessee} onChange={v => setImage("sigLessee", v)} />
        ) : (
          <SignaturePad label="立契約書人簽名" value={images.sigLessor} onChange={v => setImage("sigLessor", v)} />
        )}
        <p className="text-xs text-gray-400 -mt-2">用手指或觸控筆在框內簽名，簽錯可按「清除重簽」。</p>
      </Card>

      <Card title="④ 身分證照片（選填）">
        {idKeys.length > 0 && (
          <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 mb-3 text-sm text-amber-900">
            可以不上傳，直接送出簽署。<br />🔒 若上傳，<b>照片會自動加上浮水印</b>，在您的手機上加好才上傳，僅作為本契約附件。
            <span className="block mt-1">浮水印文字：「{photoWatermark(fields)}」</span>
          </div>
        )}
        <div className="grid grid-cols-2 gap-3">
          {role === "lessee" ? (
            <>
              <PhotoInput label="正面" optional value={images.idLesseeFront} onChange={v => setImage("idLesseeFront", v)} watermark={photoWatermark(fields)} />
              <PhotoInput label="反面" optional value={images.idLesseeBack} onChange={v => setImage("idLesseeBack", v)} watermark={photoWatermark(fields)} />
            </>
          ) : (
            <>
              {data.uploaded.includes("idLessorFront")
                ? <p className="text-sm text-emerald-600">✓ 正面已由承辦人上傳</p>
                : <PhotoInput label="正面" optional value={images.idLessorFront} onChange={v => setImage("idLessorFront", v)} watermark={photoWatermark(fields)} />}
              {data.uploaded.includes("idLessorBack")
                ? <p className="text-sm text-emerald-600">✓ 反面已由承辦人上傳</p>
                : <PhotoInput label="反面" optional value={images.idLessorBack} onChange={v => setImage("idLessorBack", v)} watermark={photoWatermark(fields)} />}
            </>
          )}
        </div>
        {idKeys.some(k => images[k]) && (
          <div className="mt-4 border-t border-gray-100 pt-3">
            <p className="text-sm font-semibold text-gray-700 mb-2">預覽：實際送出的照片（已加浮水印）</p>
            {idKeys.map(k => images[k] && (
              <figure key={k} className="mb-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={images[k]} alt={IMAGE_NAME[k] + "預覽"} className="w-full max-w-md border border-gray-200 rounded-lg" />
                <figcaption className="text-xs text-gray-500 mt-1">{IMAGE_NAME[k]}</figcaption>
              </figure>
            ))}
            <p className="text-xs text-gray-400">看不清楚的話，點上方照片可以重拍。</p>
          </div>
        )}
      </Card>

      <label className="flex items-start gap-2 bg-white border border-gray-200 rounded-xl p-4 mb-4 text-sm text-gray-700">
        <input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} className="mt-1 w-4 h-4" />
        <span>我已詳細閱讀並同意本契約全部條款，上方簽名為本人親簽，並同意以電子方式簽署本契約。</span>
      </label>

      {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
      <div className="sticky bottom-0 bg-gray-50 py-3">
        <button onClick={submit} disabled={busy || missing.length > 0} className="w-full bg-blue-500 text-white rounded-lg py-3 text-sm font-medium disabled:opacity-40">
          {busy ? "送出中…（請勿關閉，約 10～30 秒）" : missing.length ? `還缺：${missing.join("、")}` : "確認送出簽署"}
        </button>
      </div>
    </Shell>
  );
}

const IMAGE_NAME: Record<ContractImageKey, string> = {
  sigReview: "審閱簽名",
  sigLessor: "簽名",
  sigLessee: "簽名",
  idLessorFront: "身分證正面",
  idLessorBack: "身分證反面",
  idLesseeFront: "身分證正面",
  idLesseeBack: "身分證反面",
  deedLessor: "車位權狀",
  passbookLessor: "甲方存摺封面",
};

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen bg-gray-50 py-6 px-4" style={{ colorScheme: "light", touchAction: "manipulation" }}>
      <div className="mx-auto w-full max-w-3xl">
        <h1 className="text-xl font-bold text-gray-800 mb-4">📝 停車位租賃契約　線上簽署</h1>
        {children}
      </div>
    </div>
  );
}

function Notice({ icon, title, text, children }: { icon: string; title: string; text: string; children?: React.ReactNode }) {
  return (
    <div className="bg-white border border-gray-200 rounded-xl p-6 text-center">
      <div className="text-4xl mb-2">{icon}</div>
      <h2 className="text-lg font-bold text-gray-800 mb-1">{title}</h2>
      <p className="text-sm text-gray-500">{text}</p>
      {children}
    </div>
  );
}
