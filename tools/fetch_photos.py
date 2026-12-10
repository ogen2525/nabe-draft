"""開発用：Wikimedia Commons から定番具材の写真候補を集める。
使い方: python3 tools/fetch_photos.py search   -> tools/candidates.json
        python3 tools/fetch_photos.py download -> img/ingredients/*.jpg, js/photos.js
選んだ候補の番号は tools/choices.json（{名前: 番号}）で指定する（既定は0）。"""
import json, re, sys, urllib.parse, urllib.request, io, os, html
from PIL import Image

UA = {'User-Agent': 'nabe-draft-photo-fetcher/1.0 (https://github.com/ogen2525/nabe-draft)'}
API = 'https://commons.wikimedia.org/w/api.php'
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TERMS = {
  '白菜': 'Chinese cabbage', '長ねぎ': 'Allium fistulosum negi', '春菊': 'intitle:shungiku', 'しいたけ': 'shiitake',
  'えのき': 'intitle:enoki', 'しめじ': 'bunashimeji', 'まいたけ': 'maitake', 'にんじん': 'carrots vegetable',
  '大根': 'daikon radish', '水菜': 'mizuna greens', 'もやし': 'mung bean sprouts', 'ニラ': 'garlic chives',
  'キャベツ': 'intitle:cabbage head', 'じゃがいも': 'potato tubers', 'かぼちゃ': 'kabocha squash', 'トマト': 'tomato fruit',
  'ごぼう': 'intitle:gobo', '豆腐': 'firm tofu', '厚揚げ': 'atsuage', '油揚げ': 'aburaage',
  'こんにゃく': 'konjac cake', '糸こんにゃく': 'shirataki noodles', '豚バラ': 'pork belly slices', '牛肉': 'sliced beef sukiyaki',
  '鶏もも': 'raw chicken thigh', '鶏つくね': 'tsukune', 'ラム肉': 'raw lamb meat', 'ソーセージ': 'sausage',
  '餃子': 'jiaozi dumplings', 'たら': 'cod fillet', '鮭': 'salmon fillet', 'ぶり': 'buri yellowtail fish', 'えび': 'raw shrimp',
  'かに': 'crab legs', 'ほたて': 'scallops', 'あさり': 'Ruditapes philippinarum', '牡蠣': 'oysters',
  'ちくわ': 'chikuwa', 'はんぺん': 'hanpen', 'つみれ': 'fish balls', '餅': 'kirimochi', 'うどん': 'udon',
  '春雨': 'glass noodles', 'チーズ': 'cheese wedge', 'ゆで卵': 'hard-boiled eggs',
}
OK = re.compile(r'^(cc0|public domain|pd|cc[- ]by(-sa)?[- ]\d)', re.I)

CACHE = os.environ.get('PHOTO_CACHE', '/tmp/nabe-photo-cache')

def get(url, tries=6):
    import time, urllib.error, hashlib
    url = url.split('?')[0] if 'upload.wikimedia.org' in url or 'thumb.wikimedia.org' in url else url
    cp = os.path.join(CACHE, hashlib.sha1(url.encode()).hexdigest())
    if 'api.php' not in url and os.path.exists(cp):
        return open(cp, 'rb').read()
    if os.environ.get('PHOTO_OFFLINE') and 'api.php' not in url:
        raise FileNotFoundError(url)
    os.makedirs(CACHE, exist_ok=True)
    data = _get(url, tries)
    if 'api.php' not in url:
        open(cp, 'wb').write(data)
    return data

def _get(url, tries):
    import time, urllib.error
    for k in range(tries):
        try:
            time.sleep(float(os.environ.get("PHOTO_DELAY", "4")))
            url = url.replace('https://thumb.wikimedia.org/', 'https://upload.wikimedia.org/')
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429 or k == tries - 1: raise
            time.sleep(int(e.headers.get('Retry-After') or 0) or 120 * (k + 1))

def strip_tags(s):
    return html.unescape(re.sub(r'<[^>]+>', '', s or '')).strip()

def search(term, n=40):
    q = urllib.parse.urlencode({'action': 'query', 'format': 'json', 'generator': 'search', 'gsrnamespace': 6,
        'gsrsearch': term + ' filetype:bitmap', 'gsrlimit': n, 'prop': 'imageinfo',
        'iiprop': 'url|size|extmetadata|mime', 'iiurlwidth': 400})
    pages = json.loads(get(API + '?' + q)).get('query', {}).get('pages', {})
    out = []
    for p in sorted(pages.values(), key=lambda p: p.get('index', 99)):
        ii = (p.get('imageinfo') or [{}])[0]
        md = ii.get('extmetadata', {})
        lic = md.get('LicenseShortName', {}).get('value', '')
        if not OK.match(lic) or ii.get('mime') not in ('image/jpeg', 'image/png'): continue
        if ii.get('width', 0) < 500 or ii.get('height', 0) < 400: continue
        out.append({'title': p['title'], 'thumb': ii.get('thumburl'), 'page': ii.get('descriptionurl'),
                    'license': lic, 'author': strip_tags(md.get('Artist', {}).get('value', '')) or '不明'})
    return out

def cmd_search():
    p = os.path.join(ROOT, 'tools/candidates.json')
    res = json.load(open(p)) if os.path.exists(p) else {}
    only = sys.argv[2].split(',') if len(sys.argv) > 2 else list(TERMS)
    for name in only:
        term = TERMS[name]
        res[name] = search(term)[:8]
        print(name, len(res[name]), file=sys.stderr)
    json.dump(res, open(os.path.join(ROOT, 'tools/candidates.json'), 'w'), ensure_ascii=False, indent=1)

def square(data, size):
    im = Image.open(io.BytesIO(data)).convert('RGB')
    w, h = im.size; s = min(w, h)
    im = im.crop(((w - s) // 2, (h - s) // 2, (w - s) // 2 + s, (h - s) // 2 + s)).resize((size, size), Image.LANCZOS)
    return im

def cmd_sheet(which='choice'):
    """確認用コンタクトシート。which=choice なら選択中、all なら各候補を並べる"""
    cands = json.load(open(os.path.join(ROOT, 'tools/candidates.json')))
    choices = load_choices()
    names = list(TERMS)
    if which == 'all':
        names = sys.argv[3].split(',')
        cols, cells = 4, [(n, i) for n in names for i in range(min(4, len(cands[n])))]
        cols = 4
    else:
        cols, cells = 9, [(n, choices.get(n, 0)) for n in names]
    S = 150
    rows = (len(cells) + cols - 1) // cols if which != 'all' else len(names)
    sheet = Image.new('RGB', (cols * S, rows * S), 'white')
    for k, (n, i) in enumerate(cells):
        c = cands[n][i] if i < len(cands[n]) else None
        if not c: continue
        try:
            im = square(get(c['thumb']), S - 4)
        except Exception:
            continue
        if which == 'all':
            r, col = names.index(n), i
        else:
            r, col = divmod(k, cols)
        sheet.paste(im, (col * S + 2, r * S + 2))
    out = os.path.join(sys.argv[2] if len(sys.argv) > 2 else '/tmp', 'sheet-%s.jpg' % which)
    sheet.save(out, quality=80); print(out)

def load_choices():
    p = os.path.join(ROOT, 'tools/choices.json')
    return json.load(open(p)) if os.path.exists(p) else {}

def cmd_download():
    cands = json.load(open(os.path.join(ROOT, 'tools/candidates.json')))
    choices = load_choices()
    os.makedirs(os.path.join(ROOT, 'img/ingredients'), exist_ok=True)
    photos = {}
    for k, name in enumerate(TERMS):
        idx = choices.get(name, 0)
        if idx is None:  # ふさわしい写真がない具材は絵文字で表示する
            continue
        c = cands[name][idx]
        fn = 'img/ingredients/p%02d.jpg' % k
        square(get(c['thumb']), 320).save(os.path.join(ROOT, fn), quality=78, optimize=True, progressive=True)
        photos[name] = {'src': fn, 'author': c['author'][:120], 'license': c['license'], 'page': c['page'], 'title': c['title']}
    with open(os.path.join(ROOT, 'js/photos.js'), 'w') as f:
        f.write('// 定番具材の写真（Wikimedia Commons）。tools/fetch_photos.py が生成。出典は credits.html\n')
        f.write('export const PRESET_PHOTOS = ' + json.dumps(photos, ensure_ascii=False, indent=1) + ';\n')
    write_credits(photos)

def write_credits(photos):
    e = html.escape
    rows = ''.join(
        f'<li><img src="{e(p["src"])}" alt="" width="64" height="64" loading="lazy"><div><b>{e(n)}</b><br>'
        f'<a href="{e(p["page"])}" rel="noopener">{e(p["title"].replace("File:", ""))}</a><br>'
        f'作者：{e(p["author"])} ／ ライセンス：{e(p["license"])}</div></li>' for n, p in photos.items())
    page = f'''<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>写真の出典 - 鍋ドラフト会議</title><link rel="stylesheet" href="css/style.css">
<style>.cr{{list-style:none;padding:0}}.cr li{{display:flex;gap:12px;padding:10px 0;border-bottom:1px dashed var(--line);font-size:.85rem;line-height:1.5;overflow-wrap:anywhere}}.cr img{{border-radius:8px;object-fit:cover;flex:none}}.cr a{{color:var(--clay-2)}}</style>
</head><body><main>
<div class="bar"><h2>写真の出典</h2><a class="code" href="./">← ゲームへ戻る</a></div>
<p class="muted">定番具材の写真は <a href="https://commons.wikimedia.org/">Wikimedia Commons</a>・<a href="https://openverse.org/">Openverse</a>（主に Flickr）・<a href="https://unsplash.com/">Unsplash</a> から、各ライセンスに従って利用しています。
正方形に切り抜き、縮小しています（CC BY-SA の写真の改変版は同じ CC BY-SA ライセンスで提供します）。</p>
<ul class="cr">{rows}</ul>
</main></body></html>
'''
    open(os.path.join(ROOT, 'credits.html'), 'w').write(page)

if __name__ == '__main__':
    {'search': cmd_search, 'download': cmd_download, 'sheet': lambda: cmd_sheet('choice'), 'sheetall': lambda: cmd_sheet('all')}[sys.argv[1]]()
