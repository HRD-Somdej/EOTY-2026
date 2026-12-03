/**
 * ระบบพิจารณารางวัลบุคลากรดีเด่น  v2.3
 * โรงพยาบาลสมเด็จพระบรมราชเทวี ณ ศรีราชา
 *
 * Google Apps Script Web App + Google Sheets (ฐานข้อมูล)
 * - เข้าใช้งานด้วยรหัสบุคลากร + รหัสผ่าน แยกหน้า ผู้ดูแล (admin) / กรรมการ (committee)
 * - ผู้ดูแล: เพิ่มข้อมูลแบบตาราง/รายคน + รูปภาพ, จัดการกรรมการ, ดูผลการเลือก, ตั้งค่า
 * - ผลการประเมิน PMS เป็นระดับ A–D, ผลสมรรถนะเก็บและแสดงตามที่กรอก (ไม่คำนวณ/แปลผล)
 * - กรรมการ: เลือกประเภทย่อย ดูข้อมูลรายบุคคล และกด "เลือกคนนี้" ได้ 1 คนต่อประเภทย่อย
 *
 * - เปิดได้ 2 ทาง: ลิงก์ Web App (/exec) โดยตรง หรือหน้าเว็บบน GitHub Pages ที่ส่งคำขอมาที่ doPost (API)
 *
 * ติดตั้งครั้งแรก: รันฟังก์ชัน setup() ใน Apps Script Editor 1 ครั้ง
 * บัญชีผู้ดูแลเริ่มต้น: รหัสบุคลากร admin / รหัสผ่าน admin1234 (ระบบบังคับเปลี่ยนเมื่อเข้าครั้งแรก)
 */

const APP_VERSION = '2.3';

/** ผลการประเมิน PMS ที่ยอมรับ */
const PMS_GRADES = ['A', 'B', 'C', 'D'];

// ===================== ชีต =====================
const SHEET_NOMINEES = 'Nominees';
const SHEET_CONFIG = 'Config';
const SHEET_LOG = 'Log';
const SHEET_USERS = 'Users';
const SHEET_VOTES = 'Votes';
const SHEET_PHOTOS = 'Photos';
const PHOTO_MAX_CHARS = 49000;          // 1 เซลล์ใน Google Sheets เก็บได้ไม่เกิน 50,000 ตัวอักษร
const SHEET_RANKING = 'สรุปผลจัดอันดับ';

const DEFAULT_ADMIN_ID = 'admin';
const DEFAULT_ADMIN_PASSWORD = 'admin1234';
const SESSION_SECONDS = 6 * 60 * 60;   // อายุการเข้าสู่ระบบ 6 ชั่วโมง (สูงสุดของ CacheService)
const MAX_FAILED_LOGIN = 5;            // ใส่รหัสผิดเกินนี้ ล็อก 10 นาที
const LOCK_SECONDS = 10 * 60;

// ===================== ประเภทรางวัล / สมรรถนะ =====================
const CATEGORIES = [
  {
    code: '1', name: 'ประเภทที่ 1 กลุ่มบริหาร', hasManagerial: true,
    subs: [
      { code: '1.1', name: 'หัวหน้าฝ่าย/ผู้อำนวยการศูนย์/ผู้จัดการศูนย์' },
      { code: '1.2', name: 'ผู้บริหารด้านการพยาบาล (ผู้ช่วยหัวหน้าพยาบาล ผู้ตรวจการพยาบาล หัวหน้าหอผู้ป่วย)' }
    ]
  },
  {
    code: '2', name: 'ประเภทที่ 2 กลุ่มผู้ปฏิบัติงาน', hasManagerial: false,
    subs: [
      { code: '2.1', name: 'แพทย์ ทันตแพทย์ เภสัชกร' },
      { code: '2.2', name: 'พยาบาล' },
      { code: '2.3', name: 'ตำแหน่งสายงานวิชาการ/สายงานสหสาขาวิชาชีพ' },
      { code: '2.4', name: 'ตำแหน่งสายงานสนับสนุน (บรรจุด้วยระดับ 3 ขึ้นไป)' },
      { code: '2.5', name: 'ตำแหน่งสายงานที่บรรจุด้วยระดับ 1 และระดับ 2' },
      { code: '2.6', name: 'ลูกจ้างประจำ' }
    ]
  }
];

const CORE_COMPETENCIES = [
  { key: 'core1', name: 'การทำงานเป็นทีม' },
  { key: 'core2', name: 'การบริการที่ดี' },
  { key: 'core3', name: 'การมุ่งผลสัมฤทธิ์' },
  { key: 'core4', name: 'การเรียนรู้และพัฒนาตนเองอย่างต่อเนื่อง' },
  { key: 'core5', name: 'คุณธรรมจริยธรรม' }
];

const MANAGERIAL_COMPETENCIES = [
  { key: 'mgr1', name: 'ความคิดเชิงกลยุทธ์' },
  { key: 'mgr2', name: 'การบริการที่ดี' },
  { key: 'mgr3', name: 'ความเป็นผู้นำ' }
];

// ===================== โครงสร้างตาราง (แถว 1 = key ระบบ ซ่อนไว้, แถว 2 = หัวตารางภาษาไทย) =====================
const TABLES = {
  Nominees: {
    keys: ['id', 'fiscalYear', 'categoryCode', 'subCategoryCode', 'subCategoryName',
      'firstName', 'lastName', 'position', 'department',
      'positionStartDate', 'positionYears', 'workStartDate', 'workYears',
      'pmsScore', 'nominationCount',
      'core1', 'core2', 'core3', 'core4', 'core5',
      'mgr1', 'mgr2', 'mgr3',
      'remark', 'createdBy', 'createdAt', 'updatedBy', 'updatedAt'],
    th: ['รหัส', 'ประจำปี พ.ศ.', 'ประเภท', 'ประเภทย่อย', 'ชื่อประเภทย่อย',
      'ชื่อ', 'นามสกุล', 'ตำแหน่ง', 'ฝ่าย',
      'ครองตำแหน่งตั้งแต่วันที่', 'ระยะเวลาครองตำแหน่ง (ปี)', 'ปฏิบัติงานตั้งแต่วันที่', 'ระยะเวลาปฏิบัติงาน (ปี)',
      'ผลการประเมิน (PMS)', 'จำนวนครั้งที่ถูกเสนอชื่อ',
      'การทำงานเป็นทีม', 'การบริการที่ดี', 'การมุ่งผลสัมฤทธิ์', 'การเรียนรู้และพัฒนาตนเองฯ', 'คุณธรรมจริยธรรม',
      'ความคิดเชิงกลยุทธ์', 'การบริการที่ดี (บริหาร)', 'ความเป็นผู้นำ',
      'หมายเหตุ / ผลงานเด่น', 'ผู้บันทึก', 'วันที่บันทึก', 'ผู้แก้ไขล่าสุด', 'วันที่แก้ไข']
  },
  Users: {
    keys: ['id', 'name', 'role', 'salt', 'hash', 'mustChange', 'active', 'createdAt', 'lastLogin'],
    th: ['รหัสบุคลากร', 'ชื่อ-นามสกุล', 'บทบาท (admin/committee)', 'salt (ห้ามแก้)', 'hash (ห้ามแก้)',
      'ต้องเปลี่ยนรหัสผ่าน', 'ใช้งาน', 'สร้างเมื่อ', 'เข้าใช้ล่าสุด']
  },
  Votes: {
    keys: ['fiscalYear', 'committeeId', 'committeeName', 'subCategoryCode', 'nomineeId', 'nomineeName', 'votedAt'],
    th: ['ประจำปี พ.ศ.', 'รหัสกรรมการ', 'ชื่อกรรมการ', 'ประเภทย่อย', 'รหัสผู้ถูกเสนอชื่อ', 'ชื่อผู้ถูกเสนอชื่อ', 'เวลาที่เลือก']
  },
  Photos: {
    keys: ['nomineeId', 'data', 'updatedAt'],
    th: ['รหัสผู้ถูกเสนอชื่อ', 'รูปภาพ (ข้อมูลเข้ารหัส ห้ามแก้)', 'อัปเดตเมื่อ']
  }
};

const DEFAULT_CONFIG = [
  ['FISCAL_YEAR', '2570', 'ประจำปี พ.ศ. ที่พิจารณา'],
  ['AS_OF_DATE', '', 'วันที่ใช้คำนวณระยะเวลา (yyyy-mm-dd) ว่าง = วันนี้'],
  ['VOTING_OPEN', 'TRUE', 'เปิดให้กรรมการเลือก (TRUE = เปิด, FALSE = ปิด)']
];
/**
 * คอลัมน์ที่ต้องเก็บเป็น "ข้อความ" — ถ้าไม่ตั้งไว้ Google Sheets จะแปลง "1.1" เป็นตัวเลขหรือวันที่เอง
 * (สาเหตุที่ v2.1 หน้ากรรมการไม่แสดงรายชื่อ)
 */
const TEXT_COLUMNS = {
  Nominees: ['fiscalYear', 'categoryCode', 'subCategoryCode', 'pmsScore', 'core1', 'core2', 'core3', 'core4', 'core5', 'mgr1', 'mgr2', 'mgr3'],
  Users: ['id'],
  Votes: ['fiscalYear', 'committeeId', 'subCategoryCode', 'nomineeId'],
  Photos: ['nomineeId']
};
/** คอลัมน์รหัสประเภทที่ต้องซ่อมถ้าถูกแปลงไปแล้ว */
const CODE_KEYS = ['categoryCode', 'subCategoryCode'];

/** ค่าตั้งของ v1.x–2.0 ที่ไม่ใช้แล้ว (ลบออกจากชีต Config อัตโนมัติ) */
const OBSOLETE_CONFIG = ['PMS_MAX', 'LEVEL_MAX', 'T1_W_PMS', 'T1_W_CORE', 'T1_W_MGR', 'T2_W_PMS', 'T2_W_CORE', 'ADMIN_EMAILS'];

// ===================== Web App =====================
function doGet(e) {
  // GitHub Pages ใช้ตรวจว่าเชื่อมต่อ Web App ได้: .../exec?api=ping
  if (e && e.parameter && e.parameter.api === 'ping') return json_({ ok: true, result: { app: 'bk-award', version: APP_VERSION } });
  try {
    return HtmlService.createTemplateFromFile(htmlFile_('Index'))
      .evaluate()
      .setTitle('ระบบพิจารณารางวัลบุคลากรดีเด่น')
      .addMetaTag('viewport', 'width=device-width, initial-scale=1')
      .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  } catch (e) {
    return HtmlService.createHtmlOutput(
      '<meta charset="utf-8"><div style="font-family:Sarabun,Tahoma,sans-serif;max-width:640px;margin:40px auto;line-height:1.7">' +
      '<h2 style="color:#b91c1c">เปิดหน้าเว็บไม่ได้</h2><p>' + e.message + '</p>' +
      '<p>วิธีแก้: ใน Apps Script Editor กด <b>+</b> › <b>HTML</b> › ตั้งชื่อ <b>Index</b> แล้ววางเนื้อหาไฟล์ Index.html ' +
      'จากนั้น Deploy › Manage deployments › แก้ไข › Version: New version</p></div>')
      .setTitle('ระบบพิจารณารางวัลบุคลากรดีเด่น');
  }
}

/** ใช้ใน Index.html แบบแยกไฟล์: <?!= include('Styles'); ?> */
function include(filename) {
  return HtmlService.createHtmlOutputFromFile(htmlFile_(filename)).getContent();
}

function htmlFile_(base) {
  const names = [base, base.toLowerCase(), base.toUpperCase(), base + '.html', base.toLowerCase() + '.html'];
  for (const n of names) {
    try { HtmlService.createHtmlOutputFromFile(n); return n; } catch (e) { /* ลองชื่อถัดไป */ }
  }
  throw new Error('ไม่พบไฟล์ HTML ชื่อ "' + base + '" ในโปรเจกต์ Apps Script');
}

// ===================== API สำหรับหน้าเว็บบน GitHub Pages =====================
/**
 * ฟังก์ชันที่หน้าเว็บภายนอกเรียกได้ (ตรวจ token/บทบาทในแต่ละฟังก์ชันเหมือนกับ google.script.run)
 * ฟังก์ชันดูแลชีต (setup, testSystem, เมนู) ไม่อยู่ในรายการนี้ จึงเรียกจากภายนอกไม่ได้
 */
const API_FUNCTIONS = {
  login: login, logout: logout, changePassword: changePassword, getAppData: getAppData,
  vote: vote, unvote: unvote, saveNominee: saveNominee, saveNomineesBulk: saveNomineesBulk, deleteNominee: deleteNominee,
  saveUser: saveUser, deleteUser: deleteUser, saveSettings: saveSettings, exportRankingSheet: exportRankingSheet,
  savePhoto: savePhoto, getPhotos: getPhotos
};

/** รับคำขอ POST { fn, args } (Content-Type: text/plain) แล้วตอบ JSON { ok, result | error } */
function doPost(e) {
  try {
    const body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    const fn = String(body.fn || '');
    if (!Object.prototype.hasOwnProperty.call(API_FUNCTIONS, fn)) throw new Error('ไม่รู้จักคำสั่ง: ' + fn);
    const args = Array.isArray(body.args) ? body.args : [];
    return json_({ ok: true, result: API_FUNCTIONS[fn].apply(null, args) });
  } catch (err) {
    return json_({ ok: false, error: String((err && err.message) || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// ===================== เมนูใน Google Sheets (ใช้ได้เฉพาะผู้ที่แก้ไขไฟล์ชีตได้) =====================
function onOpen() {
  SpreadsheetApp.getUi().createMenu('🏅 บุคลากรดีเด่น')
    .addItem('ติดตั้ง / ตรวจโครงสร้างชีต', 'setup')
    .addItem('คำนวณระยะเวลาครองตำแหน่ง/ปฏิบัติงานใหม่', 'menuRecalculate')
    .addItem('สร้างชีตสรุปผลจัดอันดับ (ปีปัจจุบัน)', 'menuExportRanking')
    .addSeparator()
    .addItem('รีเซ็ตบัญชีผู้ดูแล admin', 'menuResetAdmin')
    .addItem('เปิด Web App', 'menuOpenWebApp')
    .addToUi();
}

function menuRecalculate() {
  requireSheetUser_();
  ensureSetup_();
  const n = recalcYears_();
  SpreadsheetApp.getUi().alert('คำนวณระยะเวลาใหม่เรียบร้อย ' + n + ' รายการ');
}

function menuExportRanking() {
  requireSheetUser_();
  SpreadsheetApp.getUi().alert(exportRanking_(getConfig_().FISCAL_YEAR, 'เมนูชีต').message);
}

function menuResetAdmin() {
  requireSheetUser_();
  ensureSetup_();
  resetDefaultAdmin_();
  SpreadsheetApp.getUi().alert('รีเซ็ตแล้ว: รหัสบุคลากร ' + DEFAULT_ADMIN_ID + ' / รหัสผ่าน ' + DEFAULT_ADMIN_PASSWORD +
    '\nระบบจะบังคับให้เปลี่ยนรหัสผ่านเมื่อเข้าสู่ระบบ');
}

function menuOpenWebApp() {
  requireSheetUser_();
  const url = ScriptApp.getService().getUrl();
  const html = url
    ? '<p><a href="' + url + '" target="_blank">คลิกเพื่อเปิดระบบ (Web App)</a></p>'
    : '<p>ยังไม่ได้ Deploy เป็น Web App<br>ไปที่ Apps Script › Deploy › New deployment › Web app</p>';
  const page = '<meta charset="utf-8"><div style="font-family:Sarabun,Tahoma,sans-serif;font-size:15px">' + html + '</div>';
  SpreadsheetApp.getUi().showModalDialog(HtmlService.createHtmlOutput(page).setWidth(340).setHeight(130), 'เปิดระบบพิจารณาบุคลากรดีเด่น');
}

/**
 * ฟังก์ชันที่ไม่ได้ลงท้าย _ ถูกเรียกจากหน้าเว็บได้ จึงต้องกันไม่ให้ผู้ใช้เว็บเรียกฟังก์ชันสำหรับผู้ดูแลชีต
 * ในชีต/Editor: ผู้ใช้ปัจจุบัน = ผู้รันสคริปต์ → ผ่าน, ผู้ใช้เว็บทั่วไป (Web App รันในนามเจ้าของ) → ไม่ผ่าน
 */
function requireSheetUser_() {
  const active = Session.getActiveUser().getEmail();
  const effective = Session.getEffectiveUser().getEmail();
  if (!effective || active !== effective) throw new Error('ฟังก์ชันนี้ใช้ได้จาก Google Sheets / Apps Script Editor เท่านั้น');
}

// ===================== ติดตั้ง =====================
function setup() {
  requireSheetUser_();
  const created = ensureSetup_();
  const msg = 'ติดตั้งเรียบร้อย (v' + APP_VERSION + '): ' + getSpreadsheet_().getUrl() +
    (created ? '\nสร้างบัญชีผู้ดูแลเริ่มต้น: รหัสบุคลากร ' + DEFAULT_ADMIN_ID + ' / รหัสผ่าน ' + DEFAULT_ADMIN_PASSWORD : '');
  Logger.log(msg);
  return msg;
}

/** สร้างชีตที่ขาด + อัปเดตหัวตาราง คืนค่า true ถ้าเพิ่งสร้างบัญชี admin เริ่มต้น */
function ensureSetup_() {
  const ss = getSpreadsheet_();
  Object.keys(TABLES).forEach(name => {
    const t = TABLES[name];
    const sh = ss.getSheetByName(name) || ss.insertSheet(name);
    migrateColumns_(sh, t);
    const first = sh.getLastRow() > 0 ? sh.getRange(1, 1).getValue() : '';
    if (sh.getLastRow() === 0 || first === t.keys[0]) {
      const cur = sh.getLastRow() >= 2 ? sh.getRange(1, 1, 2, t.keys.length).getValues() : [[], []];
      if (cur[0].join('|') !== t.keys.join('|')) sh.getRange(1, 1, 1, t.keys.length).setValues([t.keys]);
      if (cur[1].join('|') !== t.th.join('|')) sh.getRange(2, 1, 1, t.th.length).setValues([t.th]);
      // คอลัมน์รหัส/ผลประเมินเก็บเป็นข้อความ (กัน "1.1" กลายเป็นตัวเลข/วันที่ และเลข 0 นำหน้าหาย)
      (TEXT_COLUMNS[name] || []).forEach(k => {
        const c = t.keys.indexOf(k) + 1;
        if (c > 0) sh.getRange(3, c, Math.max(sh.getMaxRows() - 2, 1), 1).setNumberFormat('@');
      });
      repairCodes_(sh, name);
      if (sh.getLastRow() <= 2) {
        sh.setFrozenRows(2);
        sh.getRange(1, 1, 2, t.keys.length).setFontWeight('bold').setBackground('#fde8e8');
        sh.hideRows(1);
      }
    }
  });

  let cf = ss.getSheetByName(SHEET_CONFIG) || ss.insertSheet(SHEET_CONFIG);
  if (cf.getLastRow() === 0) {
    cf.getRange(1, 1, 1, 3).setValues([['key', 'value', 'คำอธิบาย']]).setFontWeight('bold');
    cf.setFrozenRows(1);
  }
  const have = cf.getLastRow() > 1 ? cf.getRange(2, 1, cf.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  DEFAULT_CONFIG.forEach(r => { if (have.indexOf(r[0]) < 0) cf.appendRow(r); });
  have.map((k, i) => ({ k: k, row: i + 2 })).filter(x => OBSOLETE_CONFIG.indexOf(x.k) >= 0)
    .reverse().forEach(x => cf.deleteRow(x.row));
  // ปรับคำอธิบายของ FISCAL_YEAR ให้เป็น "ประจำปี พ.ศ."
  const rows = cf.getRange(2, 1, cf.getLastRow() - 1, 3).getValues();
  rows.forEach((r, i) => { if (r[0] === 'FISCAL_YEAR') cf.getRange(i + 2, 3).setValue(DEFAULT_CONFIG[0][2]); });

  let lg = ss.getSheetByName(SHEET_LOG) || ss.insertSheet(SHEET_LOG);
  if (lg.getLastRow() === 0) {
    lg.getRange(1, 1, 1, 4).setValues([['เวลา', 'ผู้ใช้', 'การกระทำ', 'รายละเอียด']]).setFontWeight('bold');
  }

  const hasAdmin = readTable_(SHEET_USERS).some(u => u.role === 'admin');
  if (!hasAdmin) { resetDefaultAdmin_(); return true; }
  return false;
}

/** ซ่อมรหัสประเภทย่อยที่ Google Sheets แปลงเป็นตัวเลข/วันที่ไปแล้ว ให้กลับเป็นข้อความ เช่น 1.1 → "1.1" */
function repairCodes_(sh, name) {
  const keys = TABLES[name].keys;
  const cols = CODE_KEYS.map(k => keys.indexOf(k)).filter(i => i >= 0);
  if (!cols.length || sh.getLastRow() < 3) return 0;
  const n = sh.getLastRow() - 2;
  let fixed = 0;
  cols.forEach(ci => {
    const rg = sh.getRange(3, ci + 1, n, 1);
    const vals = rg.getValues();
    let changed = false;
    const out = vals.map(r => {
      if (typeof r[0] === 'string' || r[0] === '') return [r[0]];
      changed = true; fixed++;
      return [normCode_(r[0])];
    });
    if (changed) rg.setNumberFormat('@').setValues(out);
  });
  if (fixed) log_('ระบบ', 'ซ่อมรหัสประเภทในชีต ' + name, fixed + ' ช่อง');
  return fixed;
}

/** แปลงรหัสประเภทที่อาจถูกแปลงเป็นตัวเลข/วันที่ ให้กลับเป็นข้อความ "x" หรือ "x.y" */
function normCode_(v) {
  if (v === '' || v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  if (isDate_(v)) {
    // "1.2" ถูกแปลงเป็นวันที่: ใช้รูปแบบตามภาษาของไฟล์ (en_US = เดือน.วัน, อื่นๆ = วัน.เดือน) แล้วเลือกแบบที่เป็นรหัสจริง
    const d = v.getDate(), m = v.getMonth() + 1;
    let us = false;
    try { us = /^en_US/.test(getSpreadsheet_().getSpreadsheetLocale()); } catch (e) {}
    const a = us ? m + '.' + d : d + '.' + m, b = us ? d + '.' + m : m + '.' + d;
    return findSub_(a) ? a : (findSub_(b) ? b : a);
  }
  return String(v).trim();
}

/**
 * ถ้าคอลัมน์ในชีต (แถว 1) ไม่ตรงกับโครงสร้างปัจจุบัน ให้จัดข้อมูลใหม่ตามชื่อคอลัมน์
 * เช่น อัปเกรดจาก v2.0 ที่มีคอลัมน์ coreAvg / mgrAvg / totalScore
 */
function migrateColumns_(sh, t) {
  if (sh.getLastRow() < 1) return;
  const width = Math.max(sh.getLastColumn(), t.keys.length);
  const old = sh.getRange(1, 1, 1, width).getValues()[0].map(String);
  if (old[0] !== t.keys[0]) return; // ไม่ใช่ชีตของระบบ หรือยังว่าง
  const oldKeys = old.filter(k => k !== '');
  if (oldKeys.join('|') === t.keys.join('|')) return;
  const n = sh.getLastRow() - 2;
  const data = n > 0 ? sh.getRange(3, 1, n, oldKeys.length).getValues() : [];
  const rows = data.map(r => t.keys.map(k => { const i = oldKeys.indexOf(k); return i >= 0 ? r[i] : ''; }));
  sh.getRange(1, 1, Math.max(sh.getLastRow(), 2), width).clearContent();
  sh.getRange(1, 1, 1, t.keys.length).setValues([t.keys]);
  sh.getRange(2, 1, 1, t.th.length).setValues([t.th]);
  if (rows.length) sh.getRange(3, 1, rows.length, t.keys.length).setValues(rows);
  log_('ระบบ', 'ปรับโครงสร้างชีต ' + sh.getName(), 'ตัดคอลัมน์: ' + oldKeys.filter(k => t.keys.indexOf(k) < 0).join(', '));
}

/** ตรวจ/ซ่อมโครงสร้างชีตไม่เกิน 1 ครั้งต่อ 10 นาที (กรณีวางโค้ดใหม่แต่ยังไม่ได้รัน setup) */
function setupOnce_() {
  const cache = CacheService.getScriptCache(), key = 'setup_ok_' + APP_VERSION;
  if (cache.get(key)) return;
  ensureSetup_();
  cache.put(key, '1', 600);
}

function resetDefaultAdmin_() {
  const sh = getSpreadsheet_().getSheetByName(SHEET_USERS);
  const users = readTable_(SHEET_USERS);
  const salt = Utilities.getUuid();
  const u = users.find(x => String(x.id) === DEFAULT_ADMIN_ID) || { id: DEFAULT_ADMIN_ID, createdAt: new Date() };
  Object.assign(u, { name: 'ผู้ดูแลระบบ', role: 'admin', salt: salt, hash: hash_(salt, DEFAULT_ADMIN_PASSWORD), mustChange: true, active: true });
  writeObj_(sh, SHEET_USERS, u);
  CacheService.getScriptCache().remove('fail_' + DEFAULT_ADMIN_ID);
  log_(DEFAULT_ADMIN_ID, 'รีเซ็ตบัญชีผู้ดูแลเริ่มต้น', '');
}

/** ตรวจระบบ: เลือกฟังก์ชันนี้ใน Apps Script Editor แล้วกด Run ดูผลที่ Execution log */
function testSystem() {
  requireSheetUser_();
  const out = [];
  const step = (name, fn) => {
    const i = out.length; out.push('');
    try { fn(); out[i] = '✅ ' + name; } catch (e) { out[i] = '❌ ' + name + ' → ' + e.message; }
  };
  step('เปิดไฟล์ Google Sheets', () => { const ss = getSpreadsheet_(); out.push('   ' + ss.getName() + ' ' + ss.getUrl()); });
  step('สร้าง/ตรวจชีต', () => { ensureSetup_(); });
  step('อ่าน Config', () => { const c = getConfig_(); out.push('   ประจำปี พ.ศ. ' + c.FISCAL_YEAR + ', เปิดให้กรรมการเลือก: ' + c.VOTING_OPEN); });
  step('บัญชีผู้ใช้', () => {
    const us = readTable_(SHEET_USERS);
    out.push('   ผู้ดูแล ' + us.filter(u => u.role === 'admin').length + ' คน, กรรมการ ' + us.filter(u => u.role === 'committee').length + ' คน');
  });
  step('ไฟล์หน้าเว็บ Index', () => { out.push('   พบไฟล์ชื่อ: ' + htmlFile_('Index')); });
  step('ประกอบหน้าเว็บ', () => { HtmlService.createTemplateFromFile(htmlFile_('Index')).evaluate(); });
  step('API สำหรับ GitHub Pages (doPost)', () => {
    const r = JSON.parse(doPost({ postData: { contents: JSON.stringify({ fn: 'logout', args: [] }) } }).getContent());
    if (!r.ok) throw new Error(r.error);
    out.push('   ใช้ลิงก์ Web App (/exec) เป็น API_URL ของหน้าเว็บบน GitHub · Who has access ต้องเป็น Anyone');
  });
  step('รายชื่อที่แสดงหน้ากรรมการ', () => {
    const fy = String(getConfig_().FISCAL_YEAR);
    const all = readTable_(SHEET_NOMINEES), cur = all.filter(n => String(n.fiscalYear) === fy);
    const bySub = {};
    cur.forEach(n => bySub[n.subCategoryCode] = (bySub[n.subCategoryCode] || 0) + 1);
    out.push('   ประจำปี พ.ศ. ' + fy + ': ' + cur.length + ' คน ' + JSON.stringify(bySub) +
      (all.length > cur.length ? ' (ปีอื่น ' + (all.length - cur.length) + ' คน ไม่แสดง)' : ''));
    const bad = cur.filter(n => !findSub_(n.subCategoryCode));
    if (bad.length) throw new Error('รหัสประเภทย่อยไม่ถูกต้อง ' + bad.length + ' คน: ' + bad.map(n => n.firstName + ' (' + n.subCategoryCode + ')').join(', '));
  });
  step('ข้อมูลผู้ถูกเสนอชื่อ', () => { out.push('   ' + readTable_(SHEET_NOMINEES).length + ' รายการ, รูปภาพ ' + photoIds_().size + ' รูป, การเลือกของกรรมการ ' + readTable_(SHEET_VOTES).length + ' รายการ'); });
  step('URL ของ Web App', () => { out.push('   ' + (ScriptApp.getService().getUrl() || 'ยังไม่ได้ Deploy')); });
  Logger.log(out.join('\n'));
  return out.join('\n');
}

// ===================== เข้าสู่ระบบ =====================
function login(id, password) {
  setupOnce_();
  id = String(id || '').trim();
  if (!id || !password) throw new Error('กรุณากรอกรหัสบุคลากรและรหัสผ่าน');
  const cache = CacheService.getScriptCache();
  const failKey = 'fail_' + id.toLowerCase();
  const fails = Number(cache.get(failKey) || 0);
  if (fails >= MAX_FAILED_LOGIN) throw new Error('ใส่รหัสผ่านผิดหลายครั้ง กรุณารอ 10 นาทีแล้วลองใหม่ หรือติดต่อผู้ดูแลระบบ');

  const sh = getSpreadsheet_().getSheetByName(SHEET_USERS);
  const user = readTable_(SHEET_USERS).find(u => String(u.id).toLowerCase() === id.toLowerCase());
  if (!user || !isTrue_(user.active) || hash_(user.salt, password) !== user.hash) {
    cache.put(failKey, String(fails + 1), LOCK_SECONDS);
    log_(id, 'เข้าสู่ระบบไม่สำเร็จ', '');
    throw new Error('รหัสบุคลากรหรือรหัสผ่านไม่ถูกต้อง');
  }
  cache.remove(failKey);
  const token = Utilities.getUuid() + Utilities.getUuid().replace(/-/g, '');
  cache.put('s_' + token, JSON.stringify({ id: String(user.id) }), SESSION_SECONDS);
  user.lastLogin = new Date();
  writeObj_(sh, SHEET_USERS, user);
  log_(user.id, 'เข้าสู่ระบบ', user.role);
  return { token: token };
}

function logout(token) {
  if (token) CacheService.getScriptCache().remove('s_' + token);
  return { ok: true };
}

function changePassword(token, oldPassword, newPassword) {
  const me = auth_(token, null, true);
  if (hash_(me.salt, oldPassword) !== me.hash) throw new Error('รหัสผ่านเดิมไม่ถูกต้อง');
  checkPassword_(newPassword);
  if (newPassword === oldPassword) throw new Error('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านเดิม');
  me.salt = Utilities.getUuid();
  me.hash = hash_(me.salt, newPassword);
  me.mustChange = false;
  writeObj_(getSpreadsheet_().getSheetByName(SHEET_USERS), SHEET_USERS, me);
  log_(me.id, 'เปลี่ยนรหัสผ่าน', '');
  return { ok: true };
}

/**
 * ตรวจ token แล้วคืนข้อมูลผู้ใช้ (อ่านจากชีต Users ทุกครั้ง เพื่อให้การปิดบัญชีมีผลทันที)
 * role: 'admin' | 'committee' | null (ทุกบทบาท)
 */
function auth_(token, role, allowMustChange) {
  const cache = CacheService.getScriptCache();
  const raw = token ? cache.get('s_' + token) : null;
  if (!raw) throw new Error('AUTH: หมดเวลาการใช้งาน กรุณาเข้าสู่ระบบใหม่');
  const sid = JSON.parse(raw).id;
  const user = readTable_(SHEET_USERS).find(u => String(u.id) === sid);
  if (!user || !isTrue_(user.active)) { cache.remove('s_' + token); throw new Error('AUTH: บัญชีนี้ถูกปิดการใช้งาน'); }
  if (role && user.role !== role) throw new Error('คุณไม่มีสิทธิ์ใช้งานส่วนนี้');
  if (!allowMustChange && isTrue_(user.mustChange)) throw new Error('กรุณาเปลี่ยนรหัสผ่านก่อนใช้งาน');
  cache.put('s_' + token, raw, SESSION_SECONDS); // ต่ออายุ
  return user;
}

function hash_(salt, password) {
  let d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(salt) + '|' + String(password), Utilities.Charset.UTF_8);
  const s = Utilities.newBlob(String(salt)).getBytes();
  for (let i = 0; i < 50; i++) d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, d.concat(s));
  return Utilities.base64Encode(d);
}

function checkPassword_(pw) {
  if (!pw || String(pw).length < 6) throw new Error('รหัสผ่านต้องยาวอย่างน้อย 6 ตัวอักษร');
}

// ===================== ข้อมูลเริ่มต้นของแต่ละหน้า =====================
function getAppData(token) {
  const me = auth_(token, null, true);
  setupOnce_();
  const cfg = getConfig_();
  const base = {
    version: APP_VERSION,
    user: { id: String(me.id), name: me.name, role: me.role, mustChange: isTrue_(me.mustChange) },
    config: cfg,
    categories: CATEGORIES,
    core: CORE_COMPETENCIES,
    managerial: MANAGERIAL_COMPETENCIES
  };
  if (base.user.mustChange) return base;

  const nominees = listNominees_();
  if (me.role === 'admin') {
    base.nominees = nominees;
    base.votes = listVotes_();
    base.users = listUsers_();
  } else {
    const fy = String(cfg.FISCAL_YEAR);
    base.nominees = nominees.filter(n => String(n.fiscalYear) === fy).map(publicNominee_);
    base.myVotes = myVotes_(me.id, fy);
  }
  return base;
}

/** ข้อมูลที่กรรมการเห็น (ตัดข้อมูลผู้บันทึกออก) */
function publicNominee_(n) {
  const o = Object.assign({}, n);
  ['createdBy', 'createdAt', 'updatedBy', 'updatedAt'].forEach(k => delete o[k]);
  return o;
}

// ===================== กรรมการ: เลือกผู้ถูกเสนอชื่อ =====================
function vote(token, subCategoryCode, nomineeId) {
  const me = auth_(token, 'committee');
  const cfg = getConfig_();
  if (!isTrue_(cfg.VOTING_OPEN)) throw new Error('ขณะนี้ปิดการเลือกแล้ว');
  const fy = String(cfg.FISCAL_YEAR);
  const n = readTable_(SHEET_NOMINEES).find(x => x.id === nomineeId);
  if (!n || String(n.fiscalYear) !== fy || n.subCategoryCode !== subCategoryCode) throw new Error('ไม่พบผู้ถูกเสนอชื่อในประเภทย่อยนี้');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = getSpreadsheet_().getSheetByName(SHEET_VOTES);
    const existing = readTable_(SHEET_VOTES).find(v => String(v.fiscalYear) === fy &&
      String(v.committeeId) === String(me.id) && v.subCategoryCode === subCategoryCode);
    const rec = existing || { fiscalYear: fy, committeeId: String(me.id), subCategoryCode: subCategoryCode };
    Object.assign(rec, { committeeName: me.name, nomineeId: n.id, nomineeName: n.firstName + ' ' + n.lastName, votedAt: new Date() });
    writeObj_(sh, SHEET_VOTES, rec);
    log_(me.id, 'เลือก', subCategoryCode + ' → ' + rec.nomineeName);
    return { ok: true, myVotes: myVotes_(me.id, fy) };
  } finally {
    lock.releaseLock();
  }
}

function unvote(token, subCategoryCode) {
  const me = auth_(token, 'committee');
  const cfg = getConfig_();
  if (!isTrue_(cfg.VOTING_OPEN)) throw new Error('ขณะนี้ปิดการเลือกแล้ว');
  const fy = String(cfg.FISCAL_YEAR);
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const v = readTable_(SHEET_VOTES).find(x => String(x.fiscalYear) === fy &&
      String(x.committeeId) === String(me.id) && x.subCategoryCode === subCategoryCode);
    if (v) {
      getSpreadsheet_().getSheetByName(SHEET_VOTES).deleteRow(v._row);
      log_(me.id, 'ยกเลิกการเลือก', subCategoryCode);
    }
    return { ok: true, myVotes: myVotes_(me.id, fy) };
  } finally {
    lock.releaseLock();
  }
}

function myVotes_(committeeId, fy) {
  const out = {};
  readTable_(SHEET_VOTES).forEach(v => {
    if (String(v.fiscalYear) === fy && String(v.committeeId) === String(committeeId)) out[v.subCategoryCode] = v.nomineeId;
  });
  return out;
}

// ===================== ผู้ดูแล: ผู้ถูกเสนอชื่อ =====================
function saveNominee(token, input) {
  const me = auth_(token, 'admin');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const cfg = getConfig_();
    const rec = buildRecord_(input, cfg);
    const sh = getSpreadsheet_().getSheetByName(SHEET_NOMINEES);
    const now = new Date();
    const old = rec.id ? readTable_(SHEET_NOMINEES).find(x => x.id === rec.id) : null;
    if (old) {
      rec._row = old._row;
      rec.createdBy = old.createdBy;
      rec.createdAt = old.createdAt;
      rec.updatedBy = me.id;
      rec.updatedAt = now;
      if (!input.fiscalYear) rec.fiscalYear = old.fiscalYear;
      writeObj_(sh, SHEET_NOMINEES, rec);
      // ถ้าย้ายประเภทย่อย/ปี การเลือกเดิมของกรรมการไม่ตรงแล้ว → ลบออก
      if (old.subCategoryCode !== rec.subCategoryCode || String(old.fiscalYear) !== String(rec.fiscalYear)) deleteVotesFor_(rec.id);
      log_(me.id, 'แก้ไข', rec.id + ' ' + rec.firstName + ' ' + rec.lastName);
    } else {
      rec.id = newId_(now, 0);
      rec.createdBy = me.id;
      rec.createdAt = now;
      writeObj_(sh, SHEET_NOMINEES, rec);
      log_(me.id, 'เพิ่ม', rec.id + ' ' + rec.firstName + ' ' + rec.lastName);
    }
    if (input.photo) setPhoto_(rec.id, input.photo);
    else if (input.removePhoto) removePhoto_(rec.id);
    return { ok: true, id: rec.id, nominees: listNominees_() };
  } finally {
    lock.releaseLock();
  }
}

/**
 * เพิ่มหลายรายการพร้อมกันจากตาราง
 * ตรวจทุกแถวก่อน ถ้ามีแถวผิดจะไม่บันทึกเลย และคืนรายการข้อผิดพลาดพร้อมเลขแถว
 */
function saveNomineesBulk(token, rows) {
  const me = auth_(token, 'admin');
  if (!rows || !rows.length) throw new Error('ไม่มีข้อมูลในตาราง');
  if (rows.length > 500) throw new Error('บันทึกได้ครั้งละไม่เกิน 500 แถว');
  const cfg = getConfig_();
  const recs = [], errors = [];
  rows.forEach((r, i) => {
    try { recs.push(buildRecord_(Object.assign({}, r, { id: '' }), cfg)); }
    catch (e) { errors.push({ row: Number(r._rowNo) || i + 1, message: e.message }); }
  });
  if (errors.length) return { ok: false, errors: errors };

  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const sh = getSpreadsheet_().getSheetByName(SHEET_NOMINEES);
    const keys = TABLES[SHEET_NOMINEES].keys;
    const now = new Date();
    const out = recs.map((rec, i) => {
      rec.id = newId_(now, i);
      rec.createdBy = me.id;
      rec.createdAt = now;
      return keys.map(k => (rec[k] === undefined || rec[k] === null) ? '' : rec[k]);
    });
    const start = sh.getLastRow() + 1;
    textFormat_(sh, SHEET_NOMINEES, start, out.length);
    sh.getRange(start, 1, out.length, keys.length).setValues(out);
    log_(me.id, 'เพิ่มแบบตาราง', out.length + ' รายการ');
    return { ok: true, count: out.length, nominees: listNominees_() };
  } finally {
    lock.releaseLock();
  }
}

function deleteNominee(token, id) {
  const me = auth_(token, 'admin');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const n = readTable_(SHEET_NOMINEES).find(x => x.id === id);
    if (n) {
      getSpreadsheet_().getSheetByName(SHEET_NOMINEES).deleteRow(n._row);
      deleteVotesFor_(id);
      removePhoto_(id);
      log_(me.id, 'ลบ', id + ' ' + n.firstName + ' ' + n.lastName);
    }
    return { ok: true, nominees: listNominees_(), votes: listVotes_() };
  } finally {
    lock.releaseLock();
  }
}

function deleteVotesFor_(nomineeId) {
  const sh = getSpreadsheet_().getSheetByName(SHEET_VOTES);
  readTable_(SHEET_VOTES).filter(v => v.nomineeId === nomineeId)
    .sort((a, b) => b._row - a._row)
    .forEach(v => sh.deleteRow(v._row));
}

/** คำนวณระยะเวลาครองตำแหน่ง/ปฏิบัติงาน (ปี) ในชีตใหม่ตาม AS_OF_DATE ไม่แตะข้อมูลอื่น */
function recalcYears_() {
  const cfg = getConfig_();
  const asOf = cfg.AS_OF_DATE ? parseDate_(cfg.AS_OF_DATE) : new Date();
  const sh = getSpreadsheet_().getSheetByName(SHEET_NOMINEES);
  const keys = TABLES[SHEET_NOMINEES].keys;
  const list = readTable_(SHEET_NOMINEES);
  if (!list.length) return 0;
  const cP = keys.indexOf('positionYears'), cW = keys.indexOf('workYears');
  list.forEach(o => {
    const p = o.positionStartDate ? yearsBetween_(parseDate_(o.positionStartDate), asOf) : '';
    const w = o.workStartDate ? yearsBetween_(parseDate_(o.workStartDate), asOf) : '';
    sh.getRange(o._row, cP + 1).setValue(p);
    sh.getRange(o._row, cW + 1).setValue(w);
  });
  return list.length;
}

// ===================== ผู้ดูแล: บัญชีผู้ใช้ =====================
function saveUser(token, input) {
  const me = auth_(token, 'admin');
  const id = String(input.id || '').trim();
  const name = String(input.name || '').trim();
  const role = input.role === 'admin' ? 'admin' : 'committee';
  if (!id) throw new Error('กรุณากรอกรหัสบุคลากร');
  if (!/^[A-Za-z0-9._-]{2,30}$/.test(id)) throw new Error('รหัสบุคลากรใช้ได้เฉพาะตัวอักษรอังกฤษ ตัวเลข . _ - (2–30 ตัว)');
  if (!name) throw new Error('กรุณากรอกชื่อ-นามสกุล');

  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const sh = getSpreadsheet_().getSheetByName(SHEET_USERS);
    const users = readTable_(SHEET_USERS);
    let u = users.find(x => String(x.id).toLowerCase() === id.toLowerCase());
    const isNew = !u || input.isNew;
    if (input.isNew && u) throw new Error('รหัสบุคลากร ' + id + ' มีอยู่แล้ว');
    if (!u) {
      checkPassword_(input.password);
      u = { id: id, createdAt: new Date(), mustChange: false };
    }
    const active = input.active === undefined ? (u.active === undefined ? true : isTrue_(u.active)) : !!input.active;
    // ห้ามทำให้ไม่มีผู้ดูแลที่ใช้งานได้เหลืออยู่
    if (u.role === 'admin' && (role !== 'admin' || !active)) {
      const others = users.filter(x => x.role === 'admin' && isTrue_(x.active) && String(x.id) !== String(u.id));
      if (!others.length) throw new Error('ต้องมีผู้ดูแลที่ใช้งานได้อย่างน้อย 1 คน');
    }
    u.name = name;
    u.role = role;
    u.active = active;
    if (input.password) {
      checkPassword_(input.password);
      u.salt = Utilities.getUuid();
      u.hash = hash_(u.salt, input.password);
      u.mustChange = !!input.mustChange;
    }
    writeObj_(sh, SHEET_USERS, u);
    log_(me.id, isNew ? 'เพิ่มผู้ใช้' : 'แก้ไขผู้ใช้', u.id + ' ' + u.name + ' (' + u.role + ')' + (input.password ? ' ตั้งรหัสผ่าน' : ''));
    return { ok: true, users: listUsers_() };
  } finally {
    lock.releaseLock();
  }
}

function deleteUser(token, id) {
  const me = auth_(token, 'admin');
  if (String(id) === String(me.id)) throw new Error('ไม่สามารถลบบัญชีของตัวเองได้');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const users = readTable_(SHEET_USERS);
    const u = users.find(x => String(x.id) === String(id));
    if (!u) return { ok: true, users: listUsers_() };
    if (u.role === 'admin' && !users.some(x => x.role === 'admin' && isTrue_(x.active) && String(x.id) !== String(id)))
      throw new Error('ต้องมีผู้ดูแลที่ใช้งานได้อย่างน้อย 1 คน');
    getSpreadsheet_().getSheetByName(SHEET_USERS).deleteRow(u._row);
    log_(me.id, 'ลบผู้ใช้', u.id + ' ' + u.name);
    return { ok: true, users: listUsers_() };
  } finally {
    lock.releaseLock();
  }
}

function listUsers_() {
  return readTable_(SHEET_USERS).map(u => ({
    id: String(u.id), name: u.name, role: u.role, active: isTrue_(u.active), mustChange: isTrue_(u.mustChange),
    lastLogin: u.lastLogin instanceof Date ? Utilities.formatDate(u.lastLogin, 'Asia/Bangkok', 'yyyy-MM-dd HH:mm') : ''
  }));
}

// ===================== ผู้ดูแล: ตั้งค่า / ผลการเลือก =====================
function saveSettings(token, s) {
  const me = auth_(token, 'admin');
  const fy = String(s.FISCAL_YEAR || '').trim();
  if (!/^25\d{2}$/.test(fy)) throw new Error('ประจำปี พ.ศ. ต้องเป็นตัวเลข 4 หลัก เช่น 2570');
  if (s.AS_OF_DATE) parseDate_(s.AS_OF_DATE);
  setConfig_('FISCAL_YEAR', fy);
  setConfig_('AS_OF_DATE', s.AS_OF_DATE || '');
  setConfig_('VOTING_OPEN', s.VOTING_OPEN ? 'TRUE' : 'FALSE');
  recalcYears_();
  log_(me.id, 'ตั้งค่า', 'ปี ' + fy + ', เปิดเลือก ' + (s.VOTING_OPEN ? 'ใช่' : 'ไม่'));
  return { ok: true, config: getConfig_() };
}

function exportRankingSheet(token, year) {
  const me = auth_(token, 'admin');
  return exportRanking_(year || getConfig_().FISCAL_YEAR, me.id);
}

/**
 * ชีตสรุปผลสำหรับเสนอคณะกรรมการ แยกตามประเภทย่อย
 * เรียงตามจำนวนกรรมการที่เลือก → คะแนนรวม → PMS
 */
function exportRanking_(year, by) {
  ensureSetup_();
  const fy = String(year);
  const all = readTable_(SHEET_NOMINEES).map(serialize_).filter(n => String(n.fiscalYear) === fy);
  const votes = readTable_(SHEET_VOTES).filter(v => String(v.fiscalYear) === fy);
  const ss = getSpreadsheet_();
  const sh = ss.getSheetByName(SHEET_RANKING) || ss.insertSheet(SHEET_RANKING);
  sh.clear();

  const W = 11, out = [], fmt = [];
  const pad = r => r.concat(Array(W - r.length).fill(''));
  out.push(pad(['สรุปผลการพิจารณารางวัลบุคลากรดีเด่น ประจำปี พ.ศ. ' + fy])); fmt.push([out.length, 'title']);
  out.push(pad(['โรงพยาบาลสมเด็จพระบรมราชเทวี ณ ศรีราชา  (ข้อมูล ณ ' + thaiDate_(new Date()) + ')']));
  out.push(pad(['']));

  CATEGORIES.forEach(cat => cat.subs.forEach(sub => {
    const rows = all.filter(n => n.subCategoryCode === sub.code).map(n => {
      const vs = votes.filter(v => v.nomineeId === n.id);
      return Object.assign({ voteCount: vs.length, voters: vs.map(v => v.committeeName).join(', ') }, n);
    }).sort((a, b) => b.voteCount - a.voteCount || String(a.firstName).localeCompare(String(b.firstName), 'th'));
    out.push(pad([sub.code + ' ' + sub.name + '  (' + rows.length + ' คน)'])); fmt.push([out.length, 'group']);
    out.push(['ลำดับ', 'ชื่อ–นามสกุล', 'ตำแหน่ง', 'ฝ่าย', 'กรรมการที่เลือก (คน)', 'รายชื่อกรรมการที่เลือก',
      'ผลการประเมิน (PMS)', 'จำนวนครั้งที่ถูกเสนอชื่อ', 'ระยะเวลาครองตำแหน่ง (ปี)', 'ระยะเวลาปฏิบัติงาน (ปี)', 'หมายเหตุ / ผลงานเด่น']);
    fmt.push([out.length, 'head']);
    if (!rows.length) out.push(pad(['', 'ยังไม่มีผู้ถูกเสนอชื่อ']));
    rows.forEach((n, i) => {
      out.push([i + 1, n.firstName + ' ' + n.lastName, n.position, n.department, n.voteCount, n.voters,
        n.pmsScore, n.nominationCount, n.positionYears, n.workYears, n.remark]);
      if (i === 0 && n.voteCount > 0) fmt.push([out.length, 'top']);
    });
    out.push(pad(['']));
  }));

  sh.getRange(1, 1, out.length, W).setValues(out);
  sh.getRange(1, 1, out.length, W).setFontFamily('Sarabun').setVerticalAlignment('middle');
  fmt.forEach(([r, t]) => {
    const rg = sh.getRange(r, 1, 1, W);
    if (t === 'title') rg.setFontSize(14).setFontWeight('bold');
    if (t === 'group') rg.setFontWeight('bold').setFontColor('#b91c1c');
    if (t === 'head') rg.setFontWeight('bold').setBackground('#fde8e8').setWrap(true).setBorder(true, true, true, true, true, true);
    if (t === 'top') rg.setBackground('#fff8e1').setFontWeight('bold');
  });
  [60, 200, 180, 160, 110, 240, 100, 100, 110, 110, 260].forEach((w, i) => sh.setColumnWidth(i + 1, w));
  log_(by || '', 'ส่งออกผลจัดอันดับ', 'ประจำปี พ.ศ. ' + fy + ' (' + all.length + ' คน)');
  return { ok: true, message: 'สร้างชีต "' + SHEET_RANKING + '" ประจำปี พ.ศ. ' + fy + ' เรียบร้อย (' + all.length + ' คน)' };
}

// ===================== คำนวณ =====================
function buildRecord_(input, cfg) {
  const req = { subCategoryCode: 'ประเภทย่อย', firstName: 'ชื่อ', lastName: 'นามสกุล', position: 'ตำแหน่ง', department: 'ฝ่าย',
    positionStartDate: 'วันที่เริ่มครองตำแหน่ง', workStartDate: 'วันที่เริ่มปฏิบัติงาน' };
  const missing = Object.keys(req).filter(k => !String(input[k] === undefined || input[k] === null ? '' : input[k]).trim());
  if (missing.length) throw new Error('กรุณากรอก: ' + missing.map(k => req[k]).join(', '));

  const sub = findSub_(String(input.subCategoryCode).trim());
  if (!sub) throw new Error('ประเภทย่อยไม่ถูกต้อง: ' + input.subCategoryCode + ' (ใช้ 1.1, 1.2, 2.1–2.6)');
  const cat = sub.cat;
  const asOf = cfg.AS_OF_DATE ? parseDate_(cfg.AS_OF_DATE) : new Date();
  const posStart = parseDate_(input.positionStartDate, 'วันที่เริ่มครองตำแหน่ง');
  const workStart = parseDate_(input.workStartDate, 'วันที่เริ่มปฏิบัติงาน');
  const pms = String(input.pmsScore === undefined || input.pmsScore === null ? '' : input.pmsScore).trim().toUpperCase();
  if (PMS_GRADES.indexOf(pms) < 0) throw new Error('ผลการประเมิน (PMS) ต้องเป็น ' + PMS_GRADES.join(' / ') + (pms ? ' (ได้รับ "' + pms + '")' : ''));
  const nom = input.nominationCount === '' || input.nominationCount === undefined ? 1 : toNum_(input.nominationCount);
  if (isNaN(nom) || nom < 0 || nom % 1) throw new Error('จำนวนครั้งที่ถูกเสนอชื่อต้องเป็นจำนวนเต็ม');
  const fy = String(input.fiscalYear || cfg.FISCAL_YEAR).trim();
  if (!/^25\d{2}$/.test(fy)) throw new Error('ประจำปี พ.ศ. ต้องเป็นตัวเลข 4 หลัก เช่น 2570');

  const rec = {
    id: input.id || '',
    fiscalYear: fy,
    categoryCode: cat.code,
    subCategoryCode: sub.code,
    subCategoryName: sub.name,
    firstName: String(input.firstName).trim(),
    lastName: String(input.lastName).trim(),
    position: String(input.position).trim(),
    department: String(input.department).trim(),
    positionStartDate: posStart,
    positionYears: yearsBetween_(posStart, asOf),
    workStartDate: workStart,
    workYears: yearsBetween_(workStart, asOf),
    pmsScore: pms,
    nominationCount: nom,
    remark: String(input.remark || '').trim()
  };

  // ผลการประเมินสมรรถนะ: เก็บตามที่กรอก ไม่แปลผล ไม่คำนวณ
  const readComp = (list, label) => list.forEach(c => {
    const v = String(input[c.key] === undefined || input[c.key] === null ? '' : input[c.key]).trim();
    if (!v) throw new Error('กรุณากรอกผล' + label + ' "' + c.name + '"');
    rec[c.key] = v;
  });
  readComp(CORE_COMPETENCIES, 'สมรรถนะหลัก');
  if (cat.hasManagerial) readComp(MANAGERIAL_COMPETENCIES, 'สมรรถนะบริหาร');
  else MANAGERIAL_COMPETENCIES.forEach(c => rec[c.key] = '');
  return rec;
}

function yearsBetween_(start, end) {
  if (!start || !end || end < start) return 0;
  let y = end.getFullYear() - start.getFullYear();
  let m = end.getMonth() - start.getMonth();
  if (end.getDate() < start.getDate()) m--;
  if (m < 0) { y--; m += 12; }
  return round_(y + m / 12, 2);
}

// ===================== Utilities =====================
function getSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('SPREADSHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (active) return active;
  const ss = SpreadsheetApp.create('ฐานข้อมูล ระบบพิจารณารางวัลบุคลากรดีเด่น');
  props.setProperty('SPREADSHEET_ID', ss.getId());
  return ss;
}

function getConfig_() {
  const sh = getSpreadsheet_().getSheetByName(SHEET_CONFIG);
  const cfg = {};
  DEFAULT_CONFIG.forEach(r => cfg[r[0]] = r[1]);
  if (sh && sh.getLastRow() > 1) {
    sh.getRange(2, 1, sh.getLastRow() - 1, 2).getValues().forEach(r => {
      if (r[0]) cfg[r[0]] = r[1] instanceof Date ? fmtDate_(r[1]) : String(r[1]);
    });
  }
  delete cfg.ADMIN_EMAILS; // ใช้ใน v1.x เท่านั้น
  return cfg;
}

function setConfig_(key, value) {
  const sh = getSpreadsheet_().getSheetByName(SHEET_CONFIG);
  const keys = sh.getLastRow() > 1 ? sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues().map(r => r[0]) : [];
  const i = keys.indexOf(key);
  if (i >= 0) sh.getRange(i + 2, 2).setNumberFormat('@').setValue(value);
  else sh.appendRow([key, value, '']);
}

/** อ่านชีตตาราง (ข้อมูลเริ่มแถว 3) เป็น object พร้อม _row */
function readTable_(name) {
  const sh = getSpreadsheet_().getSheetByName(name);
  const keys = TABLES[name].keys;
  if (!sh || sh.getLastRow() < 3) return [];
  return sh.getRange(3, 1, sh.getLastRow() - 2, keys.length).getValues()
    .map((r, i) => {
      const o = { _row: i + 3 };
      keys.forEach((k, j) => o[k] = r[j]);
      CODE_KEYS.forEach(k => { if (k in o) o[k] = normCode_(o[k]); });
      if ('fiscalYear' in o && o.fiscalYear !== '') o.fiscalYear = String(o.fiscalYear);
      return o;
    })
    .filter(o => o[keys[0]] !== '');
}

/** เขียนทับแถวเดิม (ถ้ามี _row) หรือเพิ่มแถวใหม่ */
function writeObj_(sh, name, obj) {
  const keys = TABLES[name].keys;
  const row = keys.map(k => (obj[k] === undefined || obj[k] === null) ? '' : obj[k]);
  if (!obj._row) obj._row = sh.getLastRow() + 1;
  textFormat_(sh, name, obj._row, 1);
  sh.getRange(obj._row, 1, 1, keys.length).setValues([row]);
}

/** ตั้งคอลัมน์ข้อความของแถวที่จะเขียน (กัน Google Sheets แปลง "1.1" เป็นตัวเลข) */
function textFormat_(sh, name, row, numRows) {
  const keys = TABLES[name].keys;
  (TEXT_COLUMNS[name] || []).forEach(k => {
    const c = keys.indexOf(k) + 1;
    if (c > 0) sh.getRange(row, c, numRows, 1).setNumberFormat('@');
  });
}

function listNominees_() {
  const withPhoto = photoIds_();
  return readTable_(SHEET_NOMINEES).map(o => {
    const n = serialize_(o);
    n.pmsScore = String(n.pmsScore);
    CORE_COMPETENCIES.concat(MANAGERIAL_COMPETENCIES).forEach(c => n[c.key] = String(n[c.key]));
    n.hasPhoto = withPhoto.has(n.id);
    return n;
  });
}

// ===================== รูปภาพบุคลากร (ชีต Photos: 1 แถวต่อ 1 คน เก็บเป็น JPEG แบบ data URL) =====================
function photoIds_() {
  const sh = getSpreadsheet_().getSheetByName(SHEET_PHOTOS);
  if (!sh || sh.getLastRow() < 3) return new Set();
  return new Set(sh.getRange(3, 1, sh.getLastRow() - 2, 1).getValues().map(r => String(r[0])).filter(Boolean));
}

function photoRow_(sh, id) {
  if (sh.getLastRow() < 3) return -1;
  const ids = sh.getRange(3, 1, sh.getLastRow() - 2, 1).getValues();
  for (let i = 0; i < ids.length; i++) if (String(ids[i][0]) === id) return i + 3;
  return -1;
}

function setPhoto_(id, dataUrl) {
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(String(dataUrl))) throw new Error('รูปภาพไม่ถูกต้อง');
  if (dataUrl.length > PHOTO_MAX_CHARS) throw new Error('รูปภาพใหญ่เกินไป กรุณาลดขนาด');
  const sh = getSpreadsheet_().getSheetByName(SHEET_PHOTOS);
  const row = photoRow_(sh, id);
  const vals = [[id, dataUrl, new Date()]];
  const r = row > 0 ? row : sh.getLastRow() + 1;
  textFormat_(sh, SHEET_PHOTOS, r, 1);
  sh.getRange(r, 1, 1, 3).setValues(vals);
}

function removePhoto_(id) {
  const sh = getSpreadsheet_().getSheetByName(SHEET_PHOTOS);
  if (!sh) return;
  const row = photoRow_(sh, id);
  if (row > 0) sh.deleteRow(row);
}

function savePhoto(token, nomineeId, dataUrl) {
  const me = auth_(token, 'admin');
  if (!readTable_(SHEET_NOMINEES).some(n => n.id === nomineeId)) throw new Error('ไม่พบผู้ถูกเสนอชื่อ');
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    if (dataUrl) setPhoto_(nomineeId, dataUrl); else removePhoto_(nomineeId);
    log_(me.id, dataUrl ? 'บันทึกรูปภาพ' : 'ลบรูปภาพ', nomineeId);
    return { ok: true, nominees: listNominees_() };
  } finally {
    lock.releaseLock();
  }
}

/** คืน { id: dataUrl } ของรายชื่อที่ขอ (กรรมการขอได้เฉพาะรายชื่อของปีที่เปิดพิจารณา) */
function getPhotos(token, ids) {
  const me = auth_(token, null);
  ids = (ids || []).map(String).slice(0, 200);
  if (me.role !== 'admin') {
    const fy = String(getConfig_().FISCAL_YEAR);
    const allowed = new Set(readTable_(SHEET_NOMINEES).filter(n => String(n.fiscalYear) === fy).map(n => n.id));
    ids = ids.filter(id => allowed.has(id));
  }
  const sh = getSpreadsheet_().getSheetByName(SHEET_PHOTOS);
  const out = {};
  if (!sh || sh.getLastRow() < 3 || !ids.length) return out;
  const want = new Set(ids);
  sh.getRange(3, 1, sh.getLastRow() - 2, 2).getValues().forEach(r => { if (want.has(String(r[0]))) out[String(r[0])] = r[1]; });
  return out;
}

function listVotes_() {
  return readTable_(SHEET_VOTES).map(v => {
    const o = serialize_(v);
    o.fiscalYear = String(o.fiscalYear);
    o.committeeId = String(o.committeeId);
    return o;
  });
}

function findSub_(code) {
  for (const cat of CATEGORIES) for (const s of cat.subs) if (s.code === code) return Object.assign({ cat: cat }, s);
  return null;
}

function newId_(d, i) {
  return 'N' + Utilities.formatDate(d, 'Asia/Bangkok', 'yyMMddHHmmss') + ('00' + i).slice(-3) + Math.floor(Math.random() * 90 + 10);
}

function serialize_(o) {
  const out = {};
  Object.keys(o).forEach(k => { if (k !== '_row') out[k] = isDate_(o[k]) ? fmtDate_(o[k]) : o[k]; });
  if (out.fiscalYear !== undefined) out.fiscalYear = String(out.fiscalYear);
  return out;
}

/** รับ yyyy-mm-dd, dd/mm/yyyy (พ.ศ. หรือ ค.ศ.), dd-mm-yyyy หรือ Date */
function parseDate_(s, label) {
  if (isDate_(s)) return s;
  const str = String(s).trim();
  let y, m, d, p;
  if ((p = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) { y = +p[1]; m = +p[2]; d = +p[3]; }
  else if ((p = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/))) { d = +p[1]; m = +p[2]; y = +p[3]; }
  else throw new Error((label || 'วันที่') + ' รูปแบบไม่ถูกต้อง: ' + str + ' (ใช้ วว/ดด/ปปปป เช่น 15/01/2561)');
  if (y > 2400) y -= 543;
  const dt = new Date(y, m - 1, d);
  if (dt.getMonth() !== m - 1 || dt.getDate() !== d) throw new Error((label || 'วันที่') + ' ไม่มีอยู่จริง: ' + str);
  return dt;
}

function toNum_(v) {
  if (typeof v === 'number') return v;
  const s = String(v === undefined || v === null ? '' : v).trim().replace(/,/g, '');
  return s === '' ? NaN : Number(s);
}
function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }
function isTrue_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function fmtDate_(d) { return Utilities.formatDate(d, 'Asia/Bangkok', 'yyyy-MM-dd'); }
function thaiDate_(d) { return d.getDate() + '/' + (d.getMonth() + 1) + '/' + (d.getFullYear() + 543); }
function avg_(a) { return a.reduce((s, v) => s + v, 0) / a.length; }
function round_(v, d) { const f = Math.pow(10, d); return Math.round(v * f) / f; }
function log_(user, action, detail) {
  const sh = getSpreadsheet_().getSheetByName(SHEET_LOG);
  if (sh) sh.appendRow([new Date(), String(user || ''), action, detail]);
}
