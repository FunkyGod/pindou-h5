"""Verify original illustration files and build a paginated delivery gallery."""
from pathlib import Path
from collections import Counter
from html import escape
from hashlib import sha256
import json
import zipfile
from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
ART = ROOT / 'artwork' / 'ip50'
manifest = json.loads((ART / 'manifest.json').read_text(encoding='utf-8'))
items = manifest['items']
assert [item['id'] for item in items] == list(range(1, 51))
ready, missing, sizes, hashes = [], [], Counter(), []
for item in items:
    file = ART / f"{item['id']:02}.png"
    if not file.exists():
        missing.append(item['id'])
        continue
    with Image.open(file) as image:
        assert image.format == 'PNG', file
        size = image.size
        image.verify()
    with Image.open(file) as image:
        image.load()
    digest = sha256(file.read_bytes()).hexdigest()
    item.update(file=file.relative_to(ROOT).as_posix(), dimensions=list(size), sha256=digest)
    sizes[f'{size[0]}x{size[1]}'] += 1
    hashes.append(digest)
    ready.append(item)
assert len(set(hashes)) == len(hashes), 'Duplicate original image content'
manifest['completed'] = len(ready)
manifest['missing_ids'] = missing
manifest['actual_dimension_counts'] = dict(sizes)
(ART / 'manifest.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding='utf-8')

STYLE = '''<style>*{box-sizing:border-box}body{margin:0;background:#faf7f0;color:#342d28;font:16px/1.6 system-ui,sans-serif}main{max-width:1150px;margin:auto;padding:24px 16px}h1{font-size:26px;line-height:1.3}.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}figure{margin:0}img{width:100%;height:auto;display:block}figcaption{padding:10px 0}a{color:inherit}nav{display:flex;gap:14px;flex-wrap:wrap;margin:20px 0}.pages{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:14px}.page{padding:16px;border:1px solid #cfc6b7;border-radius:12px}@media(max-width:600px){.grid{grid-template-columns:1fr}h1{font-size:23px}}</style>'''
def document(title, body):
    return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + escape(title) + '</title>' + STYLE + '<main>' + body + '</main></html>'
def card(item):
    number = item['id']
    return f'<figure><a href="{number:02}.png"><img src="{number:02}.png" width="1254" height="1254" alt="{escape(item["title"])}" loading="lazy"></a><figcaption><strong>{number:02} · {escape(item["title"])}</strong><br>{escape(item["bead"])}<br><a href="{number:02}.png" download>下载原画 PNG</a></figcaption></figure>'

pages = []
for offset in range(0, len(ready), 4):
    batch = ready[offset:offset + 4]
    page = f'gallery-{offset // 4 + 1:02}.html'
    previous = f'<a href="gallery-{offset // 4:02}.html">上一页</a>' if offset else ''
    following = f'<a href="gallery-{offset // 4 + 2:02}.html">下一页</a>' if offset + 4 < len(ready) else ''
    body = f'<h1>原画 {batch[0]["id"]:02}–{batch[-1]["id"]:02}</h1><nav><a href="index.html">返回总览</a>{previous}{following}</nav><div class="grid">' + ''.join(card(item) for item in batch) + '</div>'
    (ART / page).write_text(document('拼豆原画分册', body), encoding='utf-8')
    pages.append((page, batch))
links = ''.join(f'<a class="page" href="{page}">{batch[0]["id"]:02}–{batch[-1]["id"]:02}<br>{escape(batch[0]["title"])}</a>' for page, batch in pages)
dimension_description = '；'.join(f'{size} 共 {count} 张' for size, count in sizes.items())
quota_note = '第 47 张的 Image Gen 请求返回额度上限错误。' if 47 in missing else ''
body = f'<h1>50 个方案 · 高清插画原画</h1><p>已完成 {len(ready)}/50 张独立 PNG。实际尺寸为 {dimension_description}。保留原始像素，未进行插值放大。</p>'
if missing:
    body += '<p>尚缺：' + ', '.join(f'{i:02} · {items[i-1]["title"]}' for i in missing) + '。' + quota_note + '</p>'
body += '<p>这些是拼豆制作的原画素材。54×54 转换仍需配色量化、轮廓整理和关键像素精修；本次自动转换样本的五官细节仍有损失，不能当作已验收的关卡矩阵。</p>'
body += '<div class="pages">' + links + '</div><h2>本轮补图示例</h2><div class="grid">' + ''.join(card(items[i-1]) for i in [30,40,49] if i not in missing) + '</div>'
(ART / 'index.html').write_text(document('拼豆原画总览', body), encoding='utf-8')
readme = f'''# 50 个方案的插画原画

已完成 {len(ready)}/50 张。缺少编号 {missing}。

- 打开 index.html 浏览总览，gallery-XX.html 每页展示 4 张，点击图片可下载独立原图。
- 实际原图分辨率：{dimension_description}，未放大。部分上游结果未达到请求的 2048×2048，实际尺寸以 manifest.json 为准。
- manifest.json 保存方案、实际尺寸、哈希和生成来源；原始文案见项目 docs/ip50_data.json。
- {quota_note or '所有编号均已有图片文件。'}
- 原画不是已经可玩的关卡矩阵。54×54 转换需要选择主体、压缩色阶并精修五官和轮廓。30-grid54*.png 是转换试验，不是正式关卡。
- 47–50 沿用原规划的同人作品分类，未集成到游戏或发布包。
'''
(ART / 'README.md').write_text(readme, encoding='utf-8')
report = dict(target=50, png_decoded=len(ready), unique_sha256=len(set(hashes)), dimensions=dict(sizes), missing_ids=missing, gallery_pages=len(pages), result='complete' if not missing else 'partial')
(ART / 'verification.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
archive = ROOT / 'artwork' / ('ip50-originals-progress.zip' if missing else 'ip50-originals.zip')
include = [ART / f"{item['id']:02}.png" for item in ready]
include += [ART / name for name in ['manifest.json', 'README.md', 'index.html', 'verification.json']]
include += [ART / page for page, _ in pages]
with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=1) as bundle:
    for file in include:
        bundle.write(file, file.relative_to(ART))
with zipfile.ZipFile(archive) as bundle:
    assert bundle.testzip() is None
    report['zip_entries'] = len(bundle.infolist())
    report['zip_crc'] = 'PASS'
report['archive'] = archive.relative_to(ROOT).as_posix()
(ART / 'verification.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps(report, ensure_ascii=True, indent=2))
