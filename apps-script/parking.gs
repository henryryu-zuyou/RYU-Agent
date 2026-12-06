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
