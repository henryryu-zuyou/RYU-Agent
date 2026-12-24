/**
 * 車位出租紀錄 — Apps Script Web App（my-portal /parking 的後端）
 *
 * 試算表「車位出租紀錄」三個分頁：
 *   車位租約：目前的租約（新增／修改／刪除都直接改這裡）
 *   繳費紀錄：每一筆收款
 *   異動紀錄：每次新增／修改／刪除都追加一列，只增不改（歷史紀錄）
 *
 * my-portal 從伺服器端 POST JSON：{ token, action, ... }
 *   action = list | createLease | updateLease | deleteLease | addPayment | deletePayment | saveContract
 *          （遠端簽署人的連結權杖用 signToken 傳，避免跟 API token 撞名）
 *          | createRemote | getRemote | submitRemote | finalizeRemote | cancelRemote | getRemotePdf | paperPdf
 *
 * 遠端簽署（「遠端簽署」分頁）：my-portal 建立一筆待簽契約＋甲乙方各一組隨機連結權杖；
 * 雙方各自用連結簽名、上傳身分證（影像先存進「車位契約/待簽_R00x…」資料夾），
 * 兩方都簽完 → my-portal 組好 HTML 呼叫 finalizeRemote 轉 PDF、資料夾改名成正式契約編號。
 * 契約完成或作廢後，列上的身分證字號／地址／電話會清掉（PDF 內仍有）。
 *
 * 契約：saveContract 把 my-portal 組好的契約 HTML 轉成 PDF，連同簽名／身分證影像
 * 存到雲端硬碟「車位契約」資料夾（每份契約一個子資料夾），並在「契約紀錄」分頁記一列。
 * 需要雲端硬碟權限：第一次請在編輯器執行 authorizeDrive() 授權。
 *
 * 部署：部署 → 新增部署 → 網頁應用程式，執行身分「我」、存取權「所有人」。
 * 之後改程式：部署 → 管理部署作業 → ✏️ → 版本選「建立新版本」→ 部署（網址不變）。
 *
 * ⚠️ repo 裡 API_TOKEN 是佔位字；真正的值只在 Apps Script 編輯器與 Vercel 環境變數 PARKING_API_TOKEN。
 */

const SHEET_ID = '1kkFRW-3TG_ohi8UGS9hnXhGVRf7HvgPBFe_1Yf7lBeY';
const API_TOKEN = '__PARKING_API_TOKEN__';

const LEASE_SHEET = '車位租約';
const PAYMENT_SHEET = '繳費紀錄';
const LOG_SHEET = '異動紀錄';
const CONTRACT_SHEET = '契約紀錄';
const REMOTE_SHEET = '遠端簽署';
const CONTRACT_ROOT_FOLDER = '車位契約';

// [程式用 key, 試算表標題]
const LEASE_COLS = [
  ['id', '編號'],
  ['community', '社區／地址'],
  ['spot', '車位編號'],
  ['spotType', '車位類型'],
  ['ownerName', '屋主姓名'],
  ['ownerHouse', '對應房源'],
  ['tenantName', '承租人姓名'],
  ['tenantPhone', '承租人電話'],
  ['plate', '車牌'],
  ['tenantRelation', '本社區房客'],
  ['startDate', '起租日'],
  ['endDate', '到期日'],
  ['terminatedDate', '提前終止日'],
  ['monthlyRent', '月租金'],
  ['deposit', '押金'],
  ['cycleMonths', '繳費週期(月)'],
  ['periodAmount', '每期金額'],
  ['firstDueDate', '首期繳費日'],
  ['collector', '收款方式'],
  ['remote', '遙控器／磁扣'],
  ['agent', '負責業務'],
  ['note', '備註'],
  ['createdAt', '建立時間'],
  ['updatedAt', '更新時間'],
];

const PAYMENT_COLS = [
  ['id', '紀錄編號'],
  ['leaseId', '租約編號'],
  ['period', '期別'],
  ['dueDate', '應繳日'],
  ['amount', '實收金額'],
  ['paidDate', '收款日'],
  ['method', '收款方式'],
  ['note', '備註'],
  ['createdAt', '建立時間'],
];

const CONTRACT_COLS = [
  ['id', '契約編號'],
  ['leaseId', '租約編號'],
  ['signDate', '簽約日'],
  ['lesseeName', '承租人'],
  ['spot', '車位編號'],
  ['pdfUrl', '契約 PDF'],
  ['folderUrl', '資料夾'],
  ['reuse', '續約帶入資料'],
  ['createdAt', '建立時間'],
];

const REMOTE_COLS = [
  ['id', '簽署編號'],
  ['leaseId', '租約編號'],
  ['status', '狀態'],
  ['lessorName', '甲方'],
  ['lesseeName', '乙方'],
  ['spot', '車位編號'],
  ['lessorToken', '甲方權杖'],
  ['lesseeToken', '乙方權杖'],
  ['lessorSignedAt', '甲方簽署時間'],
  ['lesseeSignedAt', '乙方簽署時間'],
  ['expiresAt', '連結到期'],
  ['contractId', '契約編號'],
  ['pdfFileId', 'PDF 檔案ID'],
  ['folderId', '資料夾ID'],
  ['fields', '契約欄位(JSON)'],
  ['lessorInfo', '甲方填寫(JSON)'],
  ['lesseeInfo', '乙方填寫(JSON)'],
  ['files', '影像檔案(JSON)'],
  ['createdAt', '建立時間'],
  ['completedAt', '完成時間'],
];
// 列表給 my-portal 管理畫面用的欄位（不含個資 JSON）
const REMOTE_PUBLIC_KEYS = ['id', 'leaseId', 'status', 'lessorName', 'lesseeName', 'spot', 'lessorToken', 'lesseeToken',
  'lessorSignedAt', 'lesseeSignedAt', 'expiresAt', 'contractId', 'createdAt', 'completedAt'];
const PERSONAL_KEYS = ['lessorId', 'lessorAddr', 'lessorPhone', 'lesseeId', 'lesseeAddr', 'lesseePhone'];

const LOG_HEADERS = ['時間', '動作', '對象', '編號', '摘要', '修改前', '修改後'];

// ---------- 入口 ----------

function doPost(e) {
  let req;
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: 'JSON 格式錯誤' });
  }
  if (!req.token || req.token !== API_TOKEN) return json_({ ok: false, error: '未授權' });

  try {
    if (req.action === 'list') return json_({ ok: true, data: listAll_() });
    if (req.action === 'getRemote') return json_({ ok: true, data: getRemote_(req) });
    if (req.action === 'getRemotePdf') return json_({ ok: true, data: getRemotePdf_(req.signToken) });
    if (req.action === 'paperPdf') return json_({ ok: true, data: paperPdf_(req) });

    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      switch (req.action) {
        case 'createLease': return json_({ ok: true, data: createLease_(req.lease || {}) });
        case 'updateLease': return json_({ ok: true, data: updateLease_(req.lease || {}) });
        case 'deleteLease': return json_({ ok: true, data: deleteLease_(req.id) });
        case 'addPayment': return json_({ ok: true, data: addPayment_(req.payment || {}) });
        case 'deletePayment': return json_({ ok: true, data: deletePayment_(req.id) });
        case 'saveContract': return json_({ ok: true, data: saveContract_(req.contract || {}) });
        case 'createRemote': return json_({ ok: true, data: createRemote_(req.remote || {}) });
        case 'submitRemote': return json_({ ok: true, data: submitRemote_(req) });
        case 'finalizeRemote': return json_({ ok: true, data: finalizeRemote_(req) });
        case 'cancelRemote': return json_({ ok: true, data: cancelRemote_(req.id) });
        default: return json_({ ok: false, error: '未知的 action：' + req.action });
      }
    } finally {
      lock.releaseLock();
    }
  } catch (err) {
    return json_({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

// 瀏覽器直接開部署網址時，回一句話確認有在跑（不回資料）
function doGet() {
  return json_({ ok: true, service: '車位出租紀錄' });
}

// 手動執行一次：建好三個分頁＋標題列，順便觸發授權
function setup() {
  sheet_(LEASE_SHEET, LEASE_COLS.map(c => c[1]));
  sheet_(PAYMENT_SHEET, PAYMENT_COLS.map(c => c[1]));
  sheet_(LOG_SHEET, LOG_HEADERS);
  sheet_(CONTRACT_SHEET, CONTRACT_COLS.map(c => c[1]));
  sheet_(REMOTE_SHEET, REMOTE_COLS.map(c => c[1]));
  const ss = SpreadsheetApp.openById(SHEET_ID);
  const blank = ss.getSheetByName('工作表1') || ss.getSheetByName('Sheet1');
  if (blank && ss.getSheets().length > 1 && blank.getLastRow() === 0) ss.deleteSheet(blank);
}

// ---------- 動作 ----------

function listAll_() {
  return {
    leases: readRows_(LEASE_SHEET, LEASE_COLS),
    payments: readRows_(PAYMENT_SHEET, PAYMENT_COLS),
    contracts: readRows_(CONTRACT_SHEET, CONTRACT_COLS),
    remotes: readRows_(REMOTE_SHEET, REMOTE_COLS).map(r => {
      const o = {};
      REMOTE_PUBLIC_KEYS.forEach(k => { o[k] = r[k]; });
      return o;
    }),
  };
}

function createLease_(input) {
  const sh = sheet_(LEASE_SHEET, LEASE_COLS.map(c => c[1]));
  const rows = readRows_(LEASE_SHEET, LEASE_COLS);
  const lease = pick_(input, LEASE_COLS);
  lease.id = nextId_('P', rows.map(r => r.id).concat(loggedIds_()));
  lease.createdAt = now_();
  lease.updatedAt = lease.createdAt;
  sh.appendRow(toRow_(lease, LEASE_COLS));
  log_('新增', '租約', lease.id, leaseSummary_(lease), null, lease);
  return lease;
}

function updateLease_(input) {
  if (!input.id) throw new Error('缺少租約編號');
  const found = findRow_(LEASE_SHEET, LEASE_COLS, input.id);
  if (!found) throw new Error('找不到租約 ' + input.id);
  const before = found.obj;
  const after = Object.assign({}, before, pick_(input, LEASE_COLS));
  after.id = before.id;
  after.createdAt = before.createdAt;
  const changes = diff_(before, after);
  if (!changes.length) return before;
  after.updatedAt = now_();
  found.sheet.getRange(found.row, 1, 1, LEASE_COLS.length).setValues([toRow_(after, LEASE_COLS)]);
  log_('修改', '租約', after.id, changes.join('；'), before, after);
  return after;
}

function deleteLease_(id) {
  const found = findRow_(LEASE_SHEET, LEASE_COLS, id);
  if (!found) throw new Error('找不到租約 ' + id);
  // 連同這筆租約的繳費紀錄一起刪，每一筆都留在異動紀錄
  const pays = readRows_(PAYMENT_SHEET, PAYMENT_COLS).filter(p => p.leaseId === id);
  pays.forEach(p => deletePayment_(p.id, '（隨租約刪除）'));
  found.sheet.deleteRow(found.row);
  log_('刪除', '租約', id, leaseSummary_(found.obj), found.obj, null);
  return { id: id, deletedPayments: pays.length };
}

function addPayment_(input) {
  if (!input.leaseId) throw new Error('缺少租約編號');
  if (!findRow_(LEASE_SHEET, LEASE_COLS, input.leaseId)) throw new Error('找不到租約 ' + input.leaseId);
  const sh = sheet_(PAYMENT_SHEET, PAYMENT_COLS.map(c => c[1]));
  const rows = readRows_(PAYMENT_SHEET, PAYMENT_COLS);
  const p = pick_(input, PAYMENT_COLS);
  p.id = nextId_('F', rows.map(r => r.id).concat(loggedIds_()));
  p.createdAt = now_();
  sh.appendRow(toRow_(p, PAYMENT_COLS));
  log_('收款', '繳費', p.id,
    input.leaseId + ' 第' + p.period + '期 $' + p.amount + '（' + p.paidDate + (p.method ? '，' + p.method : '') + '）',
    null, p);
  return p;
}

function deletePayment_(id, reason) {
  const found = findRow_(PAYMENT_SHEET, PAYMENT_COLS, id);
  if (!found) throw new Error('找不到繳費紀錄 ' + id);
  found.sheet.deleteRow(found.row);
  const p = found.obj;
  log_('刪除', '繳費', id,
    p.leaseId + ' 第' + p.period + '期 $' + p.amount + (reason || ''), p, null);
  return { id: id };
}

// 手動執行一次：觸發雲端硬碟授權（saveContract 需要）
function authorizeDrive() {
  contractRoot_();
}

function saveContract_(c) {
  if (!c.leaseId || !c.html) throw new Error('契約資料不完整');
  if (!findRow_(LEASE_SHEET, LEASE_COLS, c.leaseId)) throw new Error('找不到租約 ' + c.leaseId);
  const sh = sheet_(CONTRACT_SHEET, CONTRACT_COLS.map(x => x[1]));
  const rows = readRows_(CONTRACT_SHEET, CONTRACT_COLS);
  const id = nextId_('C', rows.map(r => r.id).concat(loggedIds_()));
  const base = [id, c.leaseId, c.spot, c.lesseeName, c.signDate].filter(Boolean).join('_');

  const folder = contractRoot_().createFolder(base);
  // 原始影像（簽名、身分證）也各存一份，方便日後單獨調閱
  const images = c.images || {};
  Object.keys(images).forEach(label => {
    const m = /^data:(image\/(png|jpeg));base64,(.+)$/.exec(images[label] || '');
    if (!m) return;
    const ext = m[2] === 'png' ? 'png' : 'jpg';
    folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[3]), m[1], label + '.' + ext));
  });
  const pdf = Utilities.newBlob(c.html, 'text/html', base + '.html').getAs('application/pdf').setName('停車位租賃契約書_' + base + '.pdf');
  const file = folder.createFile(pdf);

  const rec = {
    id: id,
    leaseId: c.leaseId,
    signDate: c.signDate || '',
    lesseeName: c.lesseeName || '',
    spot: c.spot || '',
    pdfUrl: file.getUrl(),
    folderUrl: folder.getUrl(),
    reuse: c.reuse || '',
    createdAt: now_(),
  };
  sh.appendRow(toRow_(rec, CONTRACT_COLS));
  log_('簽約', '契約', id, c.leaseId + ' ' + (c.lesseeName || '') + ' 簽約日 ' + (c.signDate || ''), null,
    { id: id, leaseId: c.leaseId, pdfUrl: rec.pdfUrl });
  return rec;
}

// ---------- 遠端簽署 ----------

const ROLE_IMAGES = {
  lessor: { sigLessor: '甲方簽名', idLessorFront: '甲方身分證正面', idLessorBack: '甲方身分證反面' },
  lessee: { sigReview: '乙方審閱簽名', sigLessee: '乙方簽名', idLesseeFront: '乙方身分證正面', idLesseeBack: '乙方身分證反面' },
};

// 建立連結時管理端可先上傳的甲方文件（都可省略）
const PRE_IMAGES = {
  idLessorFront: '甲方身分證正面', idLessorBack: '甲方身分證反面',
  deedLessor: '車位權狀', passbookLessor: '甲方存摺封面',
};
// 簽署時要給雙方確認的附件
const SHARED_ATTACHMENTS = ['idLessorFront', 'idLessorBack', 'deedLessor', 'passbookLessor'];

function createRemote_(r) {
  if (!r.leaseId || !r.fields || !r.lessorToken || !r.lesseeToken) throw new Error('遠端簽署資料不完整');
  if (!findRow_(LEASE_SHEET, LEASE_COLS, r.leaseId)) throw new Error('找不到租約 ' + r.leaseId);
  const sh = sheet_(REMOTE_SHEET, REMOTE_COLS.map(x => x[1]));
  const rows = readRows_(REMOTE_SHEET, REMOTE_COLS);
  const id = nextId_('R', rows.map(x => x.id).concat(loggedIds_()));
  const f = r.fields;
  const folder = contractRoot_().createFolder(['待簽', id, r.leaseId, f.spot, f.lesseeName].filter(Boolean).join('_'));
  const files = {};
  Object.keys(PRE_IMAGES).forEach(k => {
    const m = /^data:(image\/(png|jpeg));base64,(.+)$/.exec((r.images && r.images[k]) || '');
    if (!m) return;
    const ext = m[2] === 'png' ? 'png' : 'jpg';
    files[k] = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[3]), m[1], PRE_IMAGES[k] + '.' + ext)).getId();
  });
  const rec = {
    id: id,
    leaseId: r.leaseId,
    status: '待簽署',
    lessorName: f.lessorName || '',
    lesseeName: f.lesseeName || '',
    spot: f.spot || '',
    lessorToken: r.lessorToken,
    lesseeToken: r.lesseeToken,
    lessorSignedAt: '',
    lesseeSignedAt: '',
    expiresAt: r.expiresAt || '',
    contractId: '',
    pdfFileId: '',
    folderId: folder.getId(),
    fields: JSON.stringify(f),
    lessorInfo: '',
    lesseeInfo: '',
    files: JSON.stringify(files),
    createdAt: now_(),
    completedAt: '',
  };
  sh.appendRow(toRow_(rec, REMOTE_COLS));
  log_('建立', '遠端簽署', id, r.leaseId + ' ' + (f.lessorName || '') + ' ↔ ' + (f.lesseeName || '') + '，連結到期 ' + rec.expiresAt, null,
    { id: id, leaseId: r.leaseId });
  return publicRemote_(rec);
}

function publicRemote_(rec) {
  const o = {};
  REMOTE_PUBLIC_KEYS.forEach(k => { o[k] = rec[k]; });
  return o;
}

// 依權杖（簽署人）或編號（管理端）找到那一列
function findRemote_(by) {
  const sh = sheet_(REMOTE_SHEET, REMOTE_COLS.map(c => c[1]));
  const last = sh.getLastRow();
  if (last < 2) return null;
  const values = sh.getRange(2, 1, last - 1, REMOTE_COLS.length).getDisplayValues();
  for (let i = 0; i < values.length; i++) {
    const o = {};
    REMOTE_COLS.forEach((c, j) => { o[c[0]] = values[i][j]; });
    let role = null;
    if (by.token && by.token.length >= 20) {
      if (o.lessorToken === by.token) role = 'lessor';
      else if (o.lesseeToken === by.token) role = 'lessee';
      else continue;
    } else if (!by.id || o.id !== by.id) continue;
    return { sheet: sh, row: i + 2, obj: o, role: role };
  }
  return null;
}

function writeRemote_(found) {
  found.sheet.getRange(found.row, 1, 1, REMOTE_COLS.length).setValues([toRow_(found.obj, REMOTE_COLS)]);
}

function parse_(s, dflt) {
  try { return s ? JSON.parse(s) : dflt; } catch (e) { return dflt; }
}

// 簽署人開連結（token）或管理端合成 PDF（id + withImages）時讀取
function getRemote_(req) {
  const found = findRemote_({ token: req.signToken, id: req.signToken ? null : req.id });
  if (!found) throw new Error('連結無效');
  const o = found.obj;
  const out = {
    role: found.role,
    remote: publicRemote_(o),
    fields: parse_(o.fields, {}),
    lessorInfo: stripMeta_(parse_(o.lessorInfo, null)),
    lesseeInfo: stripMeta_(parse_(o.lesseeInfo, null)),
    audit: {
      lessor: auditOf_(parse_(o.lessorInfo, null), o.lessorSignedAt),
      lessee: auditOf_(parse_(o.lesseeInfo, null), o.lesseeSignedAt),
    },
  };
  delete out.remote.lessorToken;
  delete out.remote.lesseeToken;
  // 簽署人開連結：附上甲方先上傳的文件供確認（只在待簽署且未過期時）
  if (found.role && o.status === '待簽署' && !(o.expiresAt && today_() > o.expiresAt)) {
    const pre = parse_(o.files, {});
    out.uploaded = Object.keys(PRE_IMAGES).filter(k => pre[k]);
    out.attachments = {};
    SHARED_ATTACHMENTS.filter(k => pre[k]).forEach(k => {
      const b = DriveApp.getFileById(pre[k]).getBlob();
      out.attachments[k] = 'data:' + b.getContentType() + ';base64,' + Utilities.base64Encode(b.getBytes());
    });
  }
  if (req.withImages) {
    const files = parse_(o.files, {});
    const images = {};
    Object.keys(files).forEach(k => {
      const blob = DriveApp.getFileById(files[k]).getBlob();
      images[k] = 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes());
    });
    out.images = images;
  }
  return out;
}

function stripMeta_(info) {
  if (!info) return null;
  return { id: info.id || '', addr: info.addr || '', phone: info.phone || '' };
}

function auditOf_(info, signedAt) {
  if (!signedAt) return null;
  return { signedAt: signedAt, ip: (info && info.ip) || '' };
}

function submitRemote_(req) {
  const found = findRemote_({ token: req.signToken });
  if (!found) throw new Error('連結無效');
  const o = found.obj;
  const role = found.role;
  if (o.status !== '待簽署') throw new Error('這份契約目前狀態是「' + o.status + '」，無法再簽署');
  if (o.expiresAt && today_() > o.expiresAt) throw new Error('連結已過期，請聯絡承辦人重新產生');
  if (o[role + 'SignedAt']) throw new Error('您已經簽署過了');

  // 管理端沒填乙方姓名：由乙方簽署時自己填，已填的不能改
  const f = parse_(o.fields, {});
  if (role === 'lessee' && !String(f.lesseeName || '').trim()) {
    const name = String((req.info && req.info.name) || '').trim();
    if (!name) throw new Error('請填寫姓名');
    f.lesseeName = name;
    o.fields = JSON.stringify(f);
    o.lesseeName = name;
  }

  const imgs = req.images || {};
  const folder = DriveApp.getFolderById(o.folderId);
  const files = parse_(o.files, {});
  // 建立連結時已先上傳的（甲方身分證）不用再交；身分證照片選填，沒交就略過（簽名必填）
  const need = {};
  Object.keys(ROLE_IMAGES[role]).forEach(k => { if (!files[k] && (imgs[k] || !/^id/.test(k))) need[k] = ROLE_IMAGES[role][k]; });
  Object.keys(need).forEach(k => {
    const m = /^data:(image\/(png|jpeg));base64,(.+)$/.exec(imgs[k] || '');
    if (!m) throw new Error('缺少' + need[k]);
  });
  Object.keys(need).forEach(k => {
    const m = /^data:(image\/(png|jpeg));base64,(.+)$/.exec(imgs[k]);
    const ext = m[2] === 'png' ? 'png' : 'jpg';
    files[k] = folder.createFile(Utilities.newBlob(Utilities.base64Decode(m[3]), m[1], need[k] + '.' + ext)).getId();
  });
  const info = req.info || {};
  o[role + 'Info'] = JSON.stringify({
    id: String(info.id || '').trim(), addr: String(info.addr || '').trim(), phone: String(info.phone || '').trim(),
    ip: req.ip || '', ua: String(req.ua || '').slice(0, 200),
  });
  o[role + 'SignedAt'] = now_();
  o.files = JSON.stringify(files);
  const both = !!(o.lessorSignedAt && o.lesseeSignedAt);
  if (both) o.status = '待產生契約';
  writeRemote_(found);
  log_('簽署', '遠端簽署', o.id, (role === 'lessor' ? '甲方 ' + o.lessorName : '乙方 ' + o.lesseeName) + ' 已簽署' + (req.ip ? '（IP ' + req.ip + '）' : ''), null, null);
  return { id: o.id, role: role, bothSigned: both };
}

function finalizeRemote_(req) {
  const found = findRemote_({ id: req.id });
  if (!found) throw new Error('找不到遠端簽署 ' + req.id);
  const o = found.obj;
  if (o.status === '已完成') return { already: true, contractId: o.contractId };
  if (!o.lessorSignedAt || !o.lesseeSignedAt) throw new Error('雙方尚未都簽署');
  if (!req.html) throw new Error('缺少契約內容');

  const f = parse_(o.fields, {});
  const sh = sheet_(CONTRACT_SHEET, CONTRACT_COLS.map(x => x[1]));
  const rows = readRows_(CONTRACT_SHEET, CONTRACT_COLS);
  const cid = nextId_('C', rows.map(r => r.id).concat(loggedIds_()));
  const signDate = req.signDate || today_();
  const base = [cid, o.leaseId, f.spot, f.lesseeName, signDate].filter(Boolean).join('_');
  const folder = DriveApp.getFolderById(o.folderId);
  folder.setName(base);
  const pdf = Utilities.newBlob(req.html, 'text/html', base + '.html').getAs('application/pdf').setName('停車位租賃契約書_' + base + '.pdf');
  const file = folder.createFile(pdf);

  const rec = {
    id: cid,
    leaseId: o.leaseId,
    signDate: signDate,
    lesseeName: f.lesseeName || '',
    spot: f.spot || '',
    pdfUrl: file.getUrl(),
    folderUrl: folder.getUrl(),
    reuse: req.reuse || '',
    createdAt: now_(),
  };
  sh.appendRow(toRow_(rec, CONTRACT_COLS));

  o.status = '已完成';
  o.contractId = cid;
  o.pdfFileId = file.getId();
  o.completedAt = now_();
  scrub_(o);
  writeRemote_(found);
  log_('簽約', '契約', cid, o.leaseId + ' ' + (f.lesseeName || '') + ' 遠端簽署完成（' + o.id + '）簽約日 ' + signDate, null,
    { id: cid, leaseId: o.leaseId, pdfUrl: rec.pdfUrl, remoteId: o.id });
  return rec;
}

// 清掉列上的身分證字號／地址／電話（只留 IP、裝置等簽署紀錄）
function scrub_(o) {
  const f = parse_(o.fields, {});
  PERSONAL_KEYS.forEach(k => { if (k in f) f[k] = ''; });
  o.fields = JSON.stringify(f);
  ['lessorInfo', 'lesseeInfo'].forEach(k => {
    const info = parse_(o[k], null);
    if (info) o[k] = JSON.stringify({ ip: info.ip || '', ua: info.ua || '' });
  });
}

function cancelRemote_(id) {
  const found = findRemote_({ id: id });
  if (!found) throw new Error('找不到遠端簽署 ' + id);
  const o = found.obj;
  if (o.status === '已完成') throw new Error('已完成的契約不能作廢');
  o.status = '已作廢';
  scrub_(o);
  o.files = '{}';
  writeRemote_(found);
  // 作廢的待簽資料夾（可能有身分證照片）移到垃圾桶
  try { DriveApp.getFolderById(o.folderId).setTrashed(true); } catch (e) { /* 已不存在 */ }
  log_('作廢', '遠端簽署', id, o.leaseId + ' ' + o.lessorName + ' ↔ ' + o.lesseeName, null, null);
  return { id: id, status: o.status };
}

// 簽署人下載完成的契約 PDF（完成後 30 天內）
function getRemotePdf_(token) {
  const found = findRemote_({ token: token });
  if (!found) throw new Error('連結無效');
  const o = found.obj;
  if (o.status !== '已完成' || !o.pdfFileId) throw new Error('契約尚未完成');
  const done = new Date(o.completedAt.replace(' ', 'T') + '+08:00');
  if (Date.now() - done.getTime() > 30 * 86400000) throw new Error('下載期限已過，請聯絡承辦人索取');
  const blob = DriveApp.getFileById(o.pdfFileId).getBlob();
  return { name: blob.getName(), base64: Utilities.base64Encode(blob.getBytes()) };
}

// 甲方已線上簽、乙方要簽紙本：把 my-portal 組好的 HTML 轉成 PDF 回傳（不存檔、不改狀態）
function paperPdf_(req) {
  const found = findRemote_({ token: req.signToken });
  if (!found || found.role !== 'lessor') throw new Error('連結無效');
  const o = found.obj;
  if (o.status !== '待簽署' || !o.lessorSignedAt) throw new Error('目前無法下載紙本簽署版');
  if (o.expiresAt && today_() > o.expiresAt) throw new Error('連結已過期，請重新產生');
  if (!req.html) throw new Error('缺少契約內容');
  const name = '停車位租賃契約書_紙本簽署_' + [o.leaseId, o.spot, o.lesseeName].filter(Boolean).join('_');
  const pdf = Utilities.newBlob(req.html, 'text/html', name + '.html').getAs('application/pdf');
  return { name: name + '.pdf', base64: Utilities.base64Encode(pdf.getBytes()) };
}

function today_() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
}

function contractRoot_() {
  const props = PropertiesService.getScriptProperties();
  const saved = props.getProperty('CONTRACT_FOLDER_ID');
  if (saved) {
    try { return DriveApp.getFolderById(saved); } catch (e) { /* 被刪了就重建 */ }
  }
  const it = DriveApp.getRootFolder().getFoldersByName(CONTRACT_ROOT_FOLDER);
  const folder = it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(CONTRACT_ROOT_FOLDER);
  props.setProperty('CONTRACT_FOLDER_ID', folder.getId());
  return folder;
}

// ---------- 工具 ----------

function sheet_(name, headers) {
  const ss = SpreadsheetApp.openById(SHEET_ID);
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]).setFontWeight('bold').setBackground('#e8f0fe');
    sh.setFrozenRows(1);
  }
  return sh;
}

function readRows_(name, cols) {
  const sh = sheet_(name, cols.map(c => c[1]));
  const last = sh.getLastRow();
  if (last < 2) return [];
  const values = sh.getRange(2, 1, last - 1, cols.length).getDisplayValues();
  return values
    .filter(r => r[0])
    .map(r => {
      const o = {};
      cols.forEach((c, i) => { o[c[0]] = r[i]; });
      return o;
    });
}

function findRow_(name, cols, id) {
  const sh = sheet_(name, cols.map(c => c[1]));
  const last = sh.getLastRow();
  if (last < 2 || !id) return null;
  const values = sh.getRange(2, 1, last - 1, cols.length).getDisplayValues();
  for (let i = 0; i < values.length; i++) {
    if (values[i][0] === id) {
      const o = {};
      cols.forEach((c, j) => { o[c[0]] = values[i][j]; });
      return { sheet: sh, row: i + 2, obj: o };
    }
  }
  return null;
}

function pick_(input, cols) {
  const o = {};
  cols.forEach(c => {
    const v = input[c[0]];
    o[c[0]] = v === undefined || v === null ? '' : String(v).trim();
  });
  return o;
}

// 一律加前導單引號存成純文字：電話不掉 0、日期不被轉格式
function toRow_(obj, cols) {
  return cols.map(c => {
    const v = obj[c[0]];
    return v === undefined || v === null || v === '' ? '' : "'" + String(v);
  });
}

function nextId_(prefix, ids) {
  let max = 0;
  ids.forEach(id => {
    const n = parseInt(String(id).replace(prefix, ''), 10);
    if (!isNaN(n) && n > max) max = n;
  });
  return prefix + String(max + 1).padStart(3, '0');
}

// 異動紀錄裡出現過的所有編號：刪除後編號不再重複使用，歷史紀錄才不會混淆
function loggedIds_() {
  const sh = sheet_(LOG_SHEET, LOG_HEADERS);
  const last = sh.getLastRow();
  if (last < 2) return [];
  return sh.getRange(2, 4, last - 1, 1).getDisplayValues().map(r => r[0]);
}

function diff_(before, after) {
  const out = [];
  LEASE_COLS.forEach(c => {
    const k = c[0];
    if (k === 'updatedAt' || k === 'createdAt') return;
    const a = before[k] || '';
    const b = after[k] || '';
    if (a !== b) out.push(c[1] + ' ' + (a || '（空）') + ' → ' + (b || '（空）'));
  });
  return out;
}

function leaseSummary_(l) {
  return [l.community, l.spot, l.tenantName, l.plate, l.monthlyRent ? '$' + l.monthlyRent + '/月' : '']
    .filter(Boolean).join('／');
}

function log_(action, target, id, summary, before, after) {
  const sh = sheet_(LOG_SHEET, LOG_HEADERS);
  sh.appendRow([
    "'" + now_(), action, target, "'" + id, "'" + summary,
    before ? JSON.stringify(before) : '',
    after ? JSON.stringify(after) : '',
  ]);
}

function now_() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd HH:mm:ss');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
