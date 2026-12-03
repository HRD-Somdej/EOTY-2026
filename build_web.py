#!/usr/bin/env python3
"""
ประกอบไฟล์หน้าเว็บจากโฟลเดอร์ src/

  python tools/build_web.py web  <ปลายทาง/index.html>   → หน้าเว็บสำหรับ GitHub Pages (เรียก API ผ่าน config.js)
  python tools/build_web.py gas  <ปลายทาง/Index.html>   → Index.html ไฟล์เดียว สำหรับวางใน Apps Script เอง
"""
import pathlib, re, sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC = ROOT / 'src'


def build(mode: str) -> str:
    html = (SRC / 'Index.html').read_text(encoding='utf-8')
    html = re.sub(r"<\?!= include\('(\w+)'\); \?>",
                  lambda m: (SRC / f'{m.group(1)}.html').read_text(encoding='utf-8').rstrip('\n'), html)
    if mode == 'web':
        head = ('<meta name="viewport" content="width=device-width, initial-scale=1">\n'
                '  <title>ระบบพิจารณารางวัลบุคลากรดีเด่น</title>')
        html = html.replace('<!--GITHUB_HEAD-->', head)
        html = html.replace('<!--GITHUB_CONFIG-->', '<script src="config.js"></script>')
    else:
        html = re.sub(r'[ \t]*<!--GITHUB_(HEAD|CONFIG)-->\n', '', html)
    if '<?' in html:
        raise SystemExit('พบ scriptlet ที่ยังไม่ได้แทนค่าใน Index.html')
    return html


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('web', 'gas'):
        raise SystemExit(__doc__)
    out = pathlib.Path(sys.argv[2])
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(build(sys.argv[1]), encoding='utf-8')
    print('สร้างแล้ว:', out)
