"""開発用：Wikimedia Commons のファイル名を指定して具材写真を取り込み、js/photos.js と credits.html を更新する。
使い方: python3 tools/import_wm.py '{"こんにゃく": "File:Konnyaku.jpg", ...}'
Wikimedia の方針に従い、連絡先付きの User-Agent で、間隔を空けて取得する。"""
import io, json, os, re, subprocess, sys, time, urllib.parse
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
UA = 'nabe-draft-photo-fetcher/1.0 (https://github.com/ogen2525/nabe-draft)'
FIT = set(os.environ.get('FIT', '').split(','))
OK = re.compile(r'^(cc0|public domain|pd|cc[- ]by(-sa)?[- ]\d)', re.I)

def get(u):
    time.sleep(float(os.environ.get('DELAY', '6')))
    r = subprocess.run(['curl', '-sf', '--retry', '4', '--retry-delay', '30', '-m', '60', '-A', UA, u], capture_output=True)
    if r.returncode:
        raise RuntimeError(f'curl {r.returncode}: {u}')
    return r.stdout

def main():
    want = json.loads(sys.argv[1])
    q = urllib.parse.urlencode({'action': 'query', 'format': 'json', 'titles': '|'.join(want.values()),
                                'prop': 'imageinfo', 'iiprop': 'url|extmetadata', 'iiurlwidth': 500})
    pages = {p['title']: p for p in json.loads(get('https://commons.wikimedia.org/w/api.php?' + q))['query']['pages'].values()}
    names = re.findall(r"name: '([^']+)'", open(os.path.join(ROOT, 'js/ingredients.js')).read())
    pj = os.path.join(ROOT, 'js/photos.js')
    txt = open(pj).read()
    photos = json.loads(txt[txt.index('{'):txt.rindex('}') + 1])
    for name, title in want.items():
        ii = pages[title]['imageinfo'][0]; md = ii['extmetadata']
        lic = md.get('LicenseShortName', {}).get('value', '')
        if not OK.match(lic):
            print('skip (license)', name, lic); continue
        try:
            im = Image.open(io.BytesIO(get(ii['thumburl'].replace('thumb.wikimedia.org', 'upload.wikimedia.org').split('?')[0]))).convert('RGB')
        except Exception as e:
            print('failed', name, e); continue
        w, h = im.size
        if name in FIT:  # 白背景の細長い写真は切り抜かず、白い余白で正方形に収める
            s = max(w, h); bg = Image.new('RGB', (s, s), 'white'); bg.paste(im, ((s - w) // 2, (s - h) // 2)); im = bg
        else:
            s = min(w, h); im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s))
        im = im.resize((320, 320), Image.LANCZOS)
        fn = 'img/ingredients/wm%02d.jpg' % names.index(name)
        old = photos.get(name, {}).get('src')
        if old and old != fn and os.path.exists(os.path.join(ROOT, old)):
            os.remove(os.path.join(ROOT, old))
        im.save(os.path.join(ROOT, fn), quality=78, optimize=True, progressive=True)
        photos[name] = {'src': fn, 'author': re.sub(r'<[^>]+>', '', md.get('Artist', {}).get('value', '')).strip()[:120] or '不明',
                        'license': lic, 'page': ii['descriptionurl'], 'title': title}
        print('ok', name)
    ordered = {n: photos[n] for n in names if n in photos}
    with open(pj, 'w') as f:
        f.write('// 定番具材の写真（Wikimedia Commons / Openverse）。tools/ 以下のスクリプトが生成。出典は credits.html\n')
        f.write('export const PRESET_PHOTOS = ' + json.dumps(ordered, ensure_ascii=False, indent=1) + ';\n')
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
    from fetch_photos import write_credits
    write_credits(ordered)

if __name__ == '__main__':
    main()
