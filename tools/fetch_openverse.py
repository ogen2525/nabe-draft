"""開発用：Openverse（Flickr などの CC 写真）から具材写真の候補を集める。
使い方: python3 tools/fetch_openverse.py search 名前,名前...  -> tools/candidates_ov.json
Openverse の匿名利用の回数制限（throttled）に従って待ちながら検索する。"""
import json, os, re, sys, time, urllib.parse, urllib.request, urllib.error

UA = {'User-Agent': 'nabe-draft-photo-fetcher/1.0'}
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'tools/candidates_ov.json')
TERMS = {
  'キャベツ': 'cabbage', 'じゃがいも': 'potatoes', 'ごぼう': 'burdock root', '豆腐': 'tofu', 'こんにゃく': 'konjac',
  '豚バラ': 'pork belly', 'うどん': 'udon noodles', 'チーズ': 'cheese', 'ゆで卵': 'boiled egg', 'まいたけ': 'maitake',
  'えのき': 'enoki', '鶏つくね': 'tsukune', 'つみれ': 'fish balls', '餅': 'mochi rice cake', '春雨': 'glass noodles',
  'かに': 'crab legs', 'ラム肉': 'raw lamb', 'ニラ': 'garlic chives', '鮭': 'raw salmon fillet', 'ソーセージ': 'sausages',
}

def api(q):
    url = 'https://api.openverse.org/v1/images/?' + urllib.parse.urlencode({
        'q': q, 'license': 'cc0,pdm,by,by-sa', 'category': 'photograph', 'page_size': 20, 'mature': 'false'})
    while True:
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            body = e.read().decode('utf-8', 'replace')
            m = re.search(r'available in (\d+) seconds', body)
            if e.code == 429 and m:
                wait = int(m.group(1)) + 5
                print(f'throttled, waiting {wait}s', file=sys.stderr, flush=True)
                time.sleep(wait)
                continue
            raise

def main():
    res = json.load(open(OUT)) if os.path.exists(OUT) else {}
    names = sys.argv[2].split(',') if len(sys.argv) > 2 else list(TERMS)
    for n in names:
        if n in res and res[n]:
            continue
        d = api(TERMS[n])
        out = []
        for r in d.get('results', []):
            u = r.get('url') or ''
            if not u.startswith('https://live.staticflickr.com/') or (r.get('width') or 0) < 500:
                continue
            out.append({'title': r.get('title') or '', 'url': u, 'page': r.get('foreign_landing_url') or '',
                        'author': (r.get('creator') or '不明')[:120],
                        'license': ('CC0' if r['license'] == 'cc0' else 'Public domain' if r['license'] == 'pdm'
                                    else 'CC ' + r['license'].upper() + ' ' + (r.get('license_version') or '')).strip()})
        res[n] = out
        json.dump(res, open(OUT, 'w'), ensure_ascii=False, indent=1)
        print(n, len(out), file=sys.stderr, flush=True)

def flickr(url, size):
    # Flickr の画像 URL のサイズ記号を差し替える（q=150px 正方形, b=1024px）
    return re.sub(r'(_[a-z])?\.(jpg|jpeg)$', f'_{size}.jpg', url, flags=re.I)

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return r.read()

def sheet():
    # 確認用：1行に1品、最大10候補を並べる
    from PIL import Image
    import io
    res = json.load(open(OUT))
    names = sys.argv[3].split(',') if len(sys.argv) > 3 else list(res)
    S, cols = 120, 10
    sh = Image.new('RGB', (cols * S, len(names) * S), 'white')
    for r, n in enumerate(names):
        for i, c in enumerate(res.get(n, [])[:cols]):
            try:
                im = Image.open(io.BytesIO(get(flickr(c['url'], 'q')))).convert('RGB').resize((S - 4, S - 4))
                sh.paste(im, (i * S + 2, r * S + 2))
            except Exception as e:
                print(n, i, e, file=sys.stderr)
            time.sleep(0.3)
    out = os.path.join(sys.argv[2], 'ov-sheet.jpg'); sh.save(out, quality=82); print(out)

def download():
    # tools/choices_ov.json {名前: 候補番号} の写真を取り込み、js/photos.js と credits.html を更新する
    from PIL import Image
    import io
    sys.path.insert(0, os.path.join(ROOT, 'tools'))
    from fetch_photos import write_credits
    res = json.load(open(OUT))
    choices = json.load(open(os.path.join(ROOT, 'tools/choices_ov.json')))
    names = re.findall(r"name: '([^']+)'", open(os.path.join(ROOT, 'js/ingredients.js')).read())
    pj = os.path.join(ROOT, 'js/photos.js')
    txt = open(pj).read()
    photos = json.loads(txt[txt.index('{'):txt.rindex('}') + 1])
    for n, idx in choices.items():
        c = res[n][idx]
        im = Image.open(io.BytesIO(get(flickr(c['url'], 'b')))).convert('RGB')
        w, h = im.size; s = min(w, h)
        im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s)).resize((320, 320), Image.LANCZOS)
        fn = 'img/ingredients/ov%02d.jpg' % names.index(n)
        old = photos.get(n, {}).get('src')
        if old and old != fn and os.path.exists(os.path.join(ROOT, old)):
            os.remove(os.path.join(ROOT, old))
        im.save(os.path.join(ROOT, fn), quality=78, optimize=True, progressive=True)
        photos[n] = {'src': fn, 'author': c['author'], 'license': c['license'], 'page': c['page'], 'title': c['title'] or n}
        time.sleep(0.5)
    ordered = {n: photos[n] for n in names if n in photos}
    with open(pj, 'w') as f:
        f.write('// 定番具材の写真（Wikimedia Commons / Openverse）。tools/fetch_photos.py と tools/fetch_openverse.py が生成。出典は credits.html\n')
        f.write('export const PRESET_PHOTOS = ' + json.dumps(ordered, ensure_ascii=False, indent=1) + ';\n')
    write_credits(ordered)

if __name__ == '__main__':
    {'search': main, 'sheet': sheet, 'download': download}[sys.argv[1]]()
