"""開発用：手元の写真ファイル（Unsplash などから選んだもの）を具材写真として取り込み、js/photos.js と credits.html を更新する。
    python3 tools/import_local.py 具材名 画像ファイル [作者] [写真ページURL] [ライセンス]
"""
import hashlib, json, os, re, sys
from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from fetch_photos import write_credits

def main():
    name, path = sys.argv[1], sys.argv[2]
    author = sys.argv[3] if len(sys.argv) > 3 else 'Unsplash'
    page = sys.argv[4] if len(sys.argv) > 4 else 'https://unsplash.com/'
    lic = sys.argv[5] if len(sys.argv) > 5 else 'Unsplash License'
    im = ImageOps.exif_transpose(Image.open(path)).convert('RGB')
    im = ImageOps.fit(im, (320, 320), Image.LANCZOS, centering=(0.5, 0.5))
    pj = os.path.join(ROOT, 'js/photos.js')
    src = open(pj).read()
    head, body = src.split('= ', 1)
    photos = json.loads(body.rstrip().rstrip(';'))
    assert name in photos, f'unknown ingredient {name}'
    tag = hashlib.sha1(name.encode()).hexdigest()[:6]
    rel = f'img/ingredients/us_{tag}.jpg'
    im.save(os.path.join(ROOT, rel), 'JPEG', quality=84, optimize=True, progressive=True)
    old = photos[name]['src']
    photos[name] = {'src': rel, 'author': author, 'license': lic, 'page': page, 'title': f'{name}（Unsplash）'}
    if old != rel and not any(p['src'] == old for p in photos.values()):
        try: os.remove(os.path.join(ROOT, old))
        except FileNotFoundError: pass
    head = re.sub(r'（Wikimedia Commons / Openverse）', '（Wikimedia Commons / Openverse / Unsplash）', head)
    with open(pj, 'w') as f:
        f.write(head + '= ' + json.dumps(photos, ensure_ascii=False, indent=1) + ';\n')
    write_credits(photos)
    print(name, '->', rel)

if __name__ == '__main__':
    main()
