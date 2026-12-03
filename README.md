# ระบบพิจารณารางวัลบุคลากรดีเด่น v2.3
**โรงพยาบาลสมเด็จพระบรมราชเทวี ณ ศรีราชา** — หน้าเว็บบน GitHub Pages + Google Apps Script (API) + Google Sheets (ฐานข้อมูล)

```
.github/workflows/pages.yml               เผยแพร่หน้าเว็บขึ้น GitHub Pages ทุกครั้งที่ push เข้า main
.github/workflows/deploy-apps-script.yml  ส่ง src/ ขึ้น Apps Script ด้วย clasp (ทำงานเมื่อตั้ง Secrets ครบ ไม่งั้นข้าม)
src/        โค้ดหลัก: Code.gs (เซิร์ฟเวอร์ + API doPost), Index / Styles / JavaScript (หน้าเว็บ), appsscript.json
web/config.js   API_URL = ลิงก์ Web App (/exec) — ถูกเขียนทับด้วยตัวแปร API_URL ของ repo ถ้าตั้งไว้
tools/build_web.py  ประกอบ index.html สำหรับ Pages (web) หรือ Index.html ไฟล์เดียวสำหรับ Apps Script (gas)
```

## ติดตั้ง
1. ติดตั้งฝั่ง Google ตามคู่มือ (วาง Code.gs + Index.html ใน Apps Script, รัน `setup`, Deploy เป็น Web App: **Execute as: Me**, **Who has access: Anyone**)
2. ทดสอบ `<ลิงก์ /exec>?api=ping` ต้องได้ `{"ok":true,...}`
3. Settings › Secrets and variables › Actions › Variables › `API_URL` = ลิงก์ /exec
4. Settings › Pages › Source = **GitHub Actions**
5. Actions › **Publish web (GitHub Pages)** › Run workflow → ลิงก์ระบบอยู่ที่ Settings › Pages

## ส่ง Code.gs ขึ้น Apps Script อัตโนมัติ (ไม่บังคับ)
ตั้ง Secrets: `CLASPRC_JSON` (เนื้อหา `~/.clasprc.json` หลัง `npx @google/clasp@2.4.2 login`), `SCRIPT_ID`, และ `DEPLOYMENT_ID` (ถ้าต้องการอัปเดตลิงก์ /exec เดิม) · ต้องเปิด Apps Script API ที่ https://script.google.com/home/usersettings

## ความปลอดภัย
- โค้ดใน repo ไม่มีข้อมูลบุคลากรหรือรหัสผ่าน ข้อมูลทั้งหมดอยู่ใน Google Sheets ของเจ้าของระบบ (ห้ามแชร์ไฟล์ชีต)
- API เรียกได้เฉพาะฟังก์ชันใน `API_FUNCTIONS` และทุกฟังก์ชันตรวจ token + บทบาทฝั่งเซิร์ฟเวอร์ ฟังก์ชันดูแลชีต (setup, testSystem, เมนู) เรียกจากภายนอกไม่ได้
- ห้าม commit `.clasp.json` / `.clasprc.json` (อยู่ใน .gitignore แล้ว)
