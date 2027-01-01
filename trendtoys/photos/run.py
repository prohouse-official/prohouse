# ترند تويز: تفريغ كل صور المنتجات وتركيبها بالاستوديو، بدقة 1600×1600.
#   python run.py --test 6      تجربة على 6 صور
#   python run.py               كل الصور (بيكمّل من وين وقف)
# بيطلع: out/*.jpg  و report.json  و gallery.html (🟢 جاهزة، 🔴 بدها تصوير)
import json, os, sys, time, hashlib, html, urllib.request, concurrent.futures as cf
import numpy as np, onnxruntime as ort
from PIL import Image, ImageOps, ImageFilter, ImageEnhance
from scipy import ndimage as nd

HERE = os.path.dirname(os.path.abspath(__file__)); os.chdir(HERE); Z = 1600
for d in ('src', 'cut', 'out', 'models'): os.makedirs(d, exist_ok=True)
MODELS = {'seg': ('https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/main/onnx/model.onnx', '5600024376f572a557870a5eb0afb1e5961636bef4e1e22132025467d0f03333'),
          'up': ('https://huggingface.co/gagni/real-esrgan-general-x4v3-onnx/resolve/main/realesr-general-x4v3.onnx', '83adcbbe5f96dc323c839abef6ca540e719bbdbd4c1bc91ffc7526f83073bedf')}
UA = {'User-Agent': 'Mozilla/5.0'}

def download(url, path):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(urllib.request.quote(url, safe=':/?&=%,'), headers=UA), timeout=60) as r, open(path + '.part', 'wb') as f:
                while (b := r.read(1 << 20)): f.write(b)
            os.replace(path + '.part', path); return True
        except Exception as e:
            err = e; time.sleep(2 * (i + 1))
    print('ما نزلت:', url[-60:], err); return False

def model(name):
    url, sha = MODELS[name]; p = f'models/{name}.onnx'
    if not os.path.exists(p): print('تنزيل', name); download(url, p)
    if hashlib.sha256(open(p, 'rb').read()).hexdigest() != sha: sys.exit(f'ملف {name} مش مطابق، امسحه وجرّب مرة ثانية')
    if hasattr(ort, 'preload_dlls'):
        try: ort.preload_dlls()
        except Exception: pass
    for prov in ('CUDAExecutionProvider', 'DmlExecutionProvider', 'CPUExecutionProvider'):
        if prov not in ort.get_available_providers() or (os.environ.get('CPU') and prov[0] != 'C') or (os.environ.get('CPU') and prov[1] == 'U'): continue
        so = ort.SessionOptions(); so.log_severity_level = 3
        if prov != 'CUDAExecutionProvider': so.enable_mem_pattern = False; so.enable_cpu_mem_arena = False
        opt = {'device_id': int(os.environ.get('GPU', 0))} if prov[0] == 'D' or prov[1] == 'U' else {}
        try:
            s = ort.InferenceSession(p, so, providers=[(prov, opt)]); i = s.get_inputs()[0]
            s.run(None, {i.name: np.zeros([1, 3] + ([1024, 1024] if name == 'seg' else [128, 128]), np.float32)})
            print(name, 'شغّال على', s.get_providers()[0]); return s, i.name
        except Exception as e: print(prov, 'ما زبط:', str(e)[:160])
    s = ort.InferenceSession(p, providers=['CPUExecutionProvider']); print(name, 'على المعالج'); return s, s.get_inputs()[0].name

def upscale(im):  # x4
    S, n = UP; x = np.asarray(im.convert('RGB'), np.float32).transpose(2, 0, 1) / 255; h, w = x.shape[1:]; T, P = 128, 8; st = T - 2 * P
    pad = np.pad(x, ((0, 0), (P, T), (P, T)), 'edge'); out = np.zeros((3, h * 4, w * 4), np.float32)
    for y in range(0, h, st):
        for q in range(0, w, st):
            o = S.run(None, {n: pad[None, :, y:y + T, q:q + T]})[0][0][:, P * 4:(T - P) * 4, P * 4:(T - P) * 4]
            a, b = min(st * 4, (h - y) * 4), min(st * 4, (w - q) * 4); out[:, y * 4:y * 4 + a, q * 4:q * 4 + b] = o[:, :a, :b]
    return Image.fromarray((np.clip(out, 0, 1) * 255).astype('uint8').transpose(1, 2, 0))

def load(f):
    im = ImageOps.exif_transpose(Image.open(f))
    if im.mode != 'RGB':
        im = im.convert('RGBA'); g = Image.new('RGBA', im.size, 'white'); g.alpha_composite(im); im = g.convert('RGB')
    return im

def segment(j, im):
    S, n = SEG; z = np.asarray(im.resize((1024, 1024), Image.BILINEAR), np.float32) / 255
    z = ((z - [.485, .456, .406]) / [.229, .224, .225]).transpose(2, 0, 1)[None].astype(np.float32)
    y = S.run(None, {n: z})[-1].squeeze().astype(np.float32)
    if y.min() < 0 or y.max() > 1.01: y = 1 / (1 + np.exp(-y))
    lab, c = nd.label(y > .3)
    if c > 1:
        sz = nd.sum(np.ones_like(y), lab, range(1, c + 1)); keep = [i + 1 for i, v in enumerate(sz) if v >= max(sz) * (.999 if j.get('one') else .03)]
        y = y * nd.binary_dilation(np.isin(lab, keep), iterations=4)
    hard = y > .35; cover = float(hard.mean())
    touch = [float(hard[:, :4].any(1).mean()), float(hard[:4].any(0).mean()), float(hard[:, -4:].any(1).mean()), float(hard[-4:].any(0).mean())]
    m = Image.fromarray((np.clip(y, 0, 1) * 255).astype('uint8')).resize(im.size, Image.BICUBIC)
    bb = Image.fromarray(((np.asarray(m) > 40) * 255).astype('uint8')).getbbox()
    if not bb or cover < .004: return None, dict(empty=1)
    bb = (max(0, bb[0] - 6), max(0, bb[1] - 6), min(im.width, bb[2] + 6), min(im.height, bb[3] + 6)); c = im.crop(bb); m = m.crop(bb); native = max(c.size)
    if native < 560 or j.get('weak'): u = upscale(c); c = Image.blend(c.resize(u.size, Image.LANCZOS), u, .5); m = m.resize(c.size, Image.BICUBIC)
    s = min(1, 1500 / max(c.size))
    if s < 1: c = c.resize((round(c.width * s), round(c.height * s)), Image.LANCZOS); m = m.resize(c.size, Image.LANCZOS)
    al = np.clip((np.asarray(m, np.float32) / 255 - .3) / .5, 0, 1); rgb = np.asarray(c, np.float32); core = al > .97
    if core.any():  # لون الحافة بينأخذ من جوّا المنتج، فما بيضل خط أبيض حوليه
        idx = nd.distance_transform_edt(~core, return_distances=False, return_indices=True); inn = rgb[idx[0], idx[1]]; w = np.clip((al - .55) / .45, 0, 1)[..., None]; rgb = rgb * w + inn * (1 - w)
    o = Image.fromarray(np.dstack([rgb, al * 255]).astype('uint8'), 'RGBA'); o = o.crop(Image.fromarray(((al > .1) * 255).astype('uint8')).getbbox())
    return o, dict(cover=round(cover, 3), touch=[round(t, 3) for t in touch], native=native, src=list(im.size))

SHADOW = dict(park=(120, 28, 8), ramp=(150, 95, 0), court=(8, 45, 110), track=(18, 20, 24), steps=(4, 70, 64), dune=(95, 62, 30), pink=(150, 40, 95)); BG = {}
def tone(rgb): return ImageEnhance.Contrast(ImageEnhance.Color(rgb).enhance(1.12)).enhance(1.05).filter(ImageFilter.UnsharpMask(1.6, 55, 2))
def studio(c, scene, flat):
    if scene not in BG: BG[scene] = Image.open(f'bg/{scene}.jpg').convert('RGB').resize((Z, Z), Image.LANCZOS)
    mw, mh = (980, 900) if flat else (1120, 1040); s = min(mw / c.width, mh / c.height); c = c.resize((max(1, round(c.width * s)), max(1, round(c.height * s))), Image.LANCZOS)
    al = c.getchannel('A'); rgb = tone(c.convert('RGB')); W, H = c.size; X = (Z - W) // 2 - 20; bottom = 1265 if H > 560 else 1200; Y = bottom - H; a = np.asarray(al, np.float32) / 255; k = .30
    sh = np.zeros((Z, Z), np.float32); ys = np.arange(Z)
    for y in range(max(0, int(bottom - H * k)), bottom):
        h = (bottom - y) / k; row = int(H - 1 - h)
        if row < 0: continue
        off = int(X + h * .558); x0, x1 = max(0, off), min(Z, off + W)
        if x1 > x0: sh[y, x0:x1] = a[row][x0 - off:x1 - off]
    S = Image.fromarray((sh * 255).astype('uint8')); g = np.clip((bottom - ys) / (H * k + 1), 0, 1)[:, None]
    m = (np.asarray(S.filter(ImageFilter.GaussianBlur(5)), np.float32) * (1 - g) + np.asarray(S.filter(ImageFilter.GaussianBlur(16)), np.float32) * g) / 255 * (.62 - .30 * g)
    low = a[int(H * .965):].max(0) if H > 40 else a.max(0); ct = np.zeros((Z, Z), np.float32); xa, xb = max(0, X), min(Z, X + W); ct[bottom - 9:bottom + 7, xa:xb] = low[xa - X:xb - X]
    ct = np.asarray(Image.fromarray((ct * 255).astype('uint8')).filter(ImageFilter.GaussianBlur(9)), np.float32) / 255
    m = np.clip(np.maximum(m, np.clip(ct * 1.15, 0, .8)), 0, 1)[..., None]; b = np.asarray(BG[scene], np.float32); out = Image.fromarray((b * (1 - m) + np.array(SHADOW[scene], np.float32) * m).astype('uint8')); out.paste(rgb, (X, Y), al); return out

def closeup(im):  # تفصيلة مقصوصة أصلاً: تحسين بس، بدون استوديو
    s = min(im.size); im = im.crop(((im.width - s) // 2, (im.height - s) // 2, (im.width + s) // 2, (im.height + s) // 2)) if max(im.size) / s < 1.15 else im
    k = Z / max(im.size); return tone(ImageOps.autocontrast(im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS), cutoff=.3, preserve_tone=True))

def why(j, r):  # أسباب العلامة الحمرا، للصورة الأولى بس
    if r.get('failed'): return ['ما نزلت الصورة']
    if r.get('empty'): return ['المنتج مش واضح بالصورة']
    o = []; t = r['touch']
    if t[3] > .06: o.append('مقصوصة من تحت')
    if t[1] > .06: o.append('مقصوصة من فوق')
    if max(t[0], t[2]) > .08: o.append('مقصوصة من الجنب')
    if r['native'] < 420: o.append('صورة صغيرة')
    elif j.get('weak'): o.append('صورة مشوشة')
    return o

def fetch(j):
    f = f"src/{j['key']}.img"
    return j, f if os.path.exists(f) or download(j['url'], f) else None

def finish(j, im, c, r):
    t = r.get('touch', [0] * 4); close = not j['main'] and (r.get('empty') or max(t) > .05 or r.get('cover', 0) > .62)
    im = closeup(im) if close or c is None else studio(c, j['scene'], j['flat']); im.save(f"out/{j['key']}.jpg", quality=92, subsampling=0); r['mode'] = 'closeup' if close else 'studio'
    if j['main']: r['flags'] = why(j, r)
    return j, r

def gallery(J, R):
    M = [j for j in J if j['main'] and j['key'] in R]; red = [j for j in M if R[j['key']].get('flags')]
    ex = {}
    for j in J:
        if not j['main'] and j['key'] in R: ex.setdefault(j['id'], []).append(j['key'])
    def card(j):
        r = R[j['key']]; f = r.get('flags') or []
        return f'<figure class="{"r" if f else "g"}"><a href="out/{j["key"]}.jpg"><img loading="lazy" src="out/{j["key"]}.jpg"></a><figcaption>{"🔴" if f else "🟢"} {html.escape(j["name"])}<small>{html.escape("، ".join(f))}</small></figcaption><div>' + ''.join(f'<a href="out/{k}.jpg"><img loading="lazy" src="out/{k}.jpg"></a>' for k in ex.get(j['id'], [])) + '</div></figure>'
    open('gallery.html', 'w', encoding='utf8').write('<!doctype html><html lang="ar" dir="rtl"><meta charset="utf-8"><title>صور ترند تويز</title><style>body{font-family:Tahoma,sans-serif;margin:20px;background:#f4f5f7}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:16px}figure{margin:0;background:#fff;border-radius:10px;overflow:hidden;border:3px solid #cfd4da}.r{border-color:#e0251b}img{width:100%;display:block}figcaption{padding:10px;font-weight:700}small{display:block;color:#b3261e}div{display:grid;grid-template-columns:repeat(4,1fr);gap:3px;padding:3px}</style>'
        f'<h1>{len(M) - len(red)} جاهزة، {len(red)} بدها تصوير</h1><h2>بدها تصوير</h2><main>' + ''.join(map(card, red)) + '</main><h2>جاهزة</h2><main>' + ''.join(card(j) for j in M if j not in red) + '</main></html>')
    return len(M), len(red)

if __name__ == '__main__':
    J = json.load(open('jobs.json', encoding='utf8')); n = int(sys.argv[sys.argv.index('--test') + 1]) if '--test' in sys.argv else 0
    only = set(sys.argv[sys.argv.index('--only') + 1].split(',')) if '--only' in sys.argv else None
    R = json.load(open('report.json', encoding='utf8')) if os.path.exists('report.json') else {}; T = [j for j in J if (j['key'] in only if only else not (j['key'] in R and os.path.exists(f"out/{j['key']}.jpg")))]
    if n: T = T[::max(1, len(T) // n)][:n]
    SEG = model('seg'); UP = model('up'); t0 = time.time(); done = 0
    with cf.ThreadPoolExecutor(8) as net, cf.ThreadPoolExecutor(max(2, (os.cpu_count() or 4) // 3)) as cpu:
        for b in range(0, len(T), 24):
            fin = []
            for j, f in net.map(fetch, T[b:b + 24]):
                try:
                    if not f: R[j['key']] = dict(failed=1, flags=['ما نزلت الصورة']); continue
                    im = load(f); c, r = segment(j, im); fin.append(cpu.submit(finish, j, im, c, r))
                except Exception as e: R[j['key']] = dict(failed=1, flags=['خطأ: ' + str(e)[:80]]); print(j['key'], e)
            for q in fin:
                j, r = q.result(); R[j['key']] = r; done += 1
            json.dump(R, open('report.json', 'w', encoding='utf8'), ensure_ascii=False); dt = time.time() - t0; print(f'{b + len(T[b:b + 24])}/{len(T)}  {dt / max(1, done):.1f} ثانية للصورة', flush=True)
    a, r = gallery(J, R); print(f'خلص: {a} منتج، {r} بدها تصوير. افتح gallery.html')
