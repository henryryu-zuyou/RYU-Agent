"use client";
// 管理端：顯示遠端簽署的甲乙方連結（複製連結／複製含說明的訊息／LINE 分享）
import { useState } from "react";
import { todayStr } from "@/lib/parking";

export type RemoteRec = {
  id: string;
  leaseId: string;
  status: string;
  lessorName: string;
  lesseeName: string;
  spot: string;
  lessorToken: string;
  lesseeToken: string;
  lessorSignedAt: string;
  lesseeSignedAt: string;
  expiresAt: string;
  contractId: string;
  createdAt: string;
  completedAt: string;
};

export function signUrl(token: string) {
  return `${window.location.origin}/sign/parking/${token}`;
}

function message(name: string, role: string, spot: string, url: string, expiresAt: string) {
  return `【停車位租賃契約線上簽署】\n${name ? name + " " : ""}您好，這是車位 ${spot} 的租賃契約（您是${role}）。\n請點連結閱讀契約、填寫資料、簽名並上傳身分證，${expiresAt} 前有效：\n${url}`;
}

export function RemoteLinks({ rec, compact }: { rec: RemoteRec; compact?: boolean }) {
  const parties = [
    { role: "甲方（出租人）", name: rec.lessorName, token: rec.lessorToken, signedAt: rec.lessorSignedAt },
    { role: "乙方（承租人）", name: rec.lesseeName, token: rec.lesseeToken, signedAt: rec.lesseeSignedAt },
  ];
  return (
    <div className="flex flex-col gap-2">
      {parties.map(p => (
        <LinkRow key={p.role} {...p} spot={rec.spot} expiresAt={rec.expiresAt} compact={compact} done={rec.status !== "待簽署"}
          paper={p.token === rec.lessorToken && rec.status === "待簽署" && !(rec.expiresAt && todayStr() > rec.expiresAt)} />
      ))}
    </div>
  );
}

function LinkRow({
  role, name, token, signedAt, spot, expiresAt, compact, done, paper,
}: { role: string; name: string; token: string; signedAt: string; spot: string; expiresAt: string; compact?: boolean; done: boolean; paper: boolean }) {
  const [copied, setCopied] = useState("");
  const url = signUrl(token);
  const msg = message(name, role, spot, url, expiresAt);
  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      window.prompt("請手動複製：", text);
    }
    setCopied(what);
    setTimeout(() => setCopied(""), 1500);
  };
  return (
    <div className="border border-gray-200 rounded-lg p-2.5 bg-white">
      <div className="flex items-center justify-between gap-2 text-sm">
        <span className="text-gray-800">{role} {name ? <b>{name}</b> : <span className="text-gray-400">（姓名待本人填寫）</span>}</span>
        {signedAt ? <span className="text-xs text-emerald-600">✓ 已簽 {signedAt.slice(5, 16)}</span> : <span className="text-xs text-amber-600">未簽</span>}
      </div>
      {!compact && <div className="text-xs text-gray-400 break-all mt-1">{url}</div>}
      {signedAt && paper && (
        <a href={`/api/sign/parking/${encodeURIComponent(token)}/pdf?paper=1`} target="_blank" rel="noreferrer" className="inline-block text-xs border border-blue-400 text-blue-600 rounded px-3 py-1.5 mt-2">📄 下載 PDF（乙方簽紙本用）</a>
      )}
      {!signedAt && !done && (
        <div className="flex flex-wrap gap-2 mt-2">
          <button type="button" onClick={() => copy(msg, "msg")} className="text-xs bg-blue-500 text-white rounded px-3 py-1.5">{copied === "msg" ? "已複製 ✓" : "複製訊息＋連結"}</button>
          <button type="button" onClick={() => copy(url, "url")} className="text-xs border border-gray-300 rounded px-3 py-1.5">{copied === "url" ? "已複製 ✓" : "只複製連結"}</button>
          <a href={`https://line.me/R/share?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer" className="text-xs border border-green-500 text-green-700 rounded px-3 py-1.5">LINE 傳送</a>
        </div>
      )}
    </div>
  );
}
