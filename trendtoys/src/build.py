import json,re,os,sys,shutil,subprocess
R='/tmp/claude-0/s/365556614094/scratchpad/';S=R+'s2/';T=R+'tt/';OUT='/home/user/prohouse/trendtoys/'
BASE=sys.argv[1] if len(sys.argv)>1 else 'https://tt.local/img/'
rd=lambda f:open(f,encoding='utf8').read()
def rep(s,*r):
    for a,b in r:
        assert a in s,a[:90]
        s=s.replace(a,b)
    return s
names=[f[:-5] for f in os.listdir(R+'web2') if re.fullmatch(r'(c|k)\d+\.webp|[wm]_.*\.webp',f)]
os.makedirs(OUT+'img',exist_ok=True)
for n in names:shutil.copy(f'{R}web2/{n}.webp',OUT+'img/')
from PIL import Image
im=Image.open(R+'web/logo.png');im.thumbnail((360,200));im.save(OUT+'img/logo.webp',quality=88)
pick=json.load(open(R+'pick.json'));BOX={}
for q in('q1.json.out','q2.json.out','q3.keep','q3.json.out'):
    for k,v in json.load(open(R+q)).items():
        if k[0] in 'wm':BOX[k[:-4]]=[round(x,4) for x in v[0]]
sh=rd(S+'shared.js');main=rd(S+'Main.js');prod=rd(S+'Product.js')
used=sorted({int(x) for x in re.findall(r"^\[(\d+),'|(?<=\n)\[(\d+)",sh) for x in x if x}|{int(k[1:]) for k in names if re.fullmatch(r'k\d+',k)})
sh=rep(sh,("document.querySelector('[data-cart]')","this.$root.querySelector('[data-cart]')"),
("if(!e||!e.currentTarget||calm()||!to||!CUT[k])return go();","if(!e||!e.currentTarget||calm()||!to||!(CUT[k]||PH[k]))return go();"),("im.src=CUT[k]","im.src=CUT[k]||PH[k]"),
("this.state=Object.assign({q:'',cart:[],","this.state=Object.assign({q:'',busy:0,"),
("setTimeout(end,800)}","setTimeout(end,800)}\n buyK(k){const p=byK(k);return buy(ID[k],p&&p.url)}"))
i=sh.index("const go=()=>");j=sh.index("\n  const to=")
sh=sh[:i]+"const go=()=>this.buyK(k).then(ok=>this.setState({open:'c',q:'',oy}));"+sh[j:]
sh=rep(sh,("ph:PH[k],cut:CUT[k],add","ph:PH[k],cut:CUT[k]||PH[k],fit:p.x?'contain':'cover',url:(LIVEP[ID[k]]||{}).url||p.url||'#',add"),
("n=s.cart.reduce((a,c)=>a+c.n,0),veh=s.cart.some(c=>byK(c.k).cat!=='part'),up=veh?[58,44].filter(k=>!s.cart.some(c=>c.k===k)):[];","n=CART.reduce((a,c)=>a+c.n,0),veh=CART.some(c=>{const p=KOF[c.pid]!==undefined&&byK(KOF[c.pid]);return p&&p.cat!=='part'}),up=veh?[58,44].filter(k=>!byK(k).off&&!CART.some(c=>c.pid===ID[k])):[];"),
("href:v==='bike'?'Category.dc.html':(PAGE==='Main'?'#prods':'Main.dc.html#prods'),pick:()=>v!=='bike'&&this.setState({tab:v})","href:catUrl(v),pick:()=>{}"),
("ما لقينا نتيجة بعينة العرض، جرّب: دراجة، درفت، سيارة","ما لقينا نتيجة، جرّب: دراجة، درفت، سيارة"),
("empty:!n,","empty:!n,err:LASTERR,home:homeUrl(),homeS:homeUrl('#sections'),homeP:homeUrl('#prods'),cartUrl:homeUrl('cart'),"),
("onQ:e=>this.setState({q:e.target.value})","onQ:e=>{this.setState({q:e.target.value});Object.keys(CFG.cats).forEach(loadCat)}"))
i=sh.index(" const ch=(i,d)");j=sh.index(" return{navs:");sh=sh[:i]+sh[j:]
i=sh.index("cart:s.cart.map(");j=sh.index("hasUp:");sh=sh[:i]+"cart:CART.map(c=>({name:c.name,n:c.n,ph:PH[KOF[c.pid]]||c.img,sumT:c.sum.toLocaleString('en'),inc:()=>setQty(c.id,c.n+1),dec:()=>setQty(c.id,c.n-1)})),total:CTOT.toLocaleString('en'),"+sh[j:]
sh=sh.replace('class Component extends','class Base extends')+'}\n'
main=rep(main,("componentDidMount(){this.go()}","componentDidMount(){this.go();setTimeout(()=>['scoot','bike','kscoot','car','part'].reduce((q,c)=>q.then(()=>loadCat(c)),Promise.resolve()),1200)}"),
("const hit=P.filter(p=>p.cat!=='part'","const hit=P.filter(p=>!p.off&&p.cat!=='part'"),(".sort((a,b)=>b.price-a.price)",".sort((a,b)=>(a.x||0)-(b.x||0)||b.price-a.price)"),
("خيار يناسبك من عينة العرض","خيار يناسبك"),("بهالمواصفات بعينة العرض","بهالمواصفات"),
("CN[v]+' منتج'","COUNT[v]?COUNT[v]+' منتج':'تسوّق القسم'"),("href:v==='bike'?'Category.dc.html':'#prods',pick:()=>v!=='bike'&&this.setState({tab:v,te:s.te+1})","href:catUrl(v),pick:()=>{}"),
("P.filter(p=>p.cat===s.tab)","P.filter(p=>p.cat===s.tab&&!p.off).sort((a,b)=>(a.x||0)-(b.x||0)).slice(0,24)"),
("GL.map(([k,name])=>{const p=byK(k);return{...this.deco(p),name,sw:[],ph:PH[k],","GL.map(([k,name])=>{const p=byK(k),l=LIVEP[ID[k]]||{};return{...this.deco(p),name,sw:[],ph:PH[k],url:l.url||p.url,priceT:(l.price||p.price).toLocaleString('en'),"),
("addG:e=>","garP:byK(0).priceT,addG:e=>"))
i=main.index("addKit:e=>");main=main[:i]+"addKit:e=>{const oy=this.at(e);kt.filter(p=>inK(p.k)&&!p.off).reduce((q,p)=>q.then(()=>buy(ID[p.k])),Promise.resolve()).then(()=>this.setState({open:'c',oy}))}}}}\n"
prod=rep(prod,("renderVals(){const s=this.state,V=[","renderVals(){const s=this.state,V=["),("c=V[s.v],","c=(V.forEach((x,i)=>{const l=LIVEP[BEAST[i]];if(l)x[2]=l.price}),V[s.v]),"),
("buy:e=>this.add(8,'سكوتر الوحش '+c[0],c[2],e)","buy:e=>this.add(s.v?'b'+s.v:8,'',0,e)"))
prod=" buyK(k){return String(k)[0]==='b'?buy(BEAST[+k.slice(1)]):super.buyK(k)}\n"+prod
sh=sh.replace("CUT[k]||PH[k]","CUT[k]||PH[k]")
card=rep(rd(S+'card.html'),('href="Product.dc.html"','href="{{ p.url }}"'),('loading="lazy">','loading="lazy" style="object-fit:{{ p.fit }}">'))
hd=rep(rd(S+'header.html'),('href="Main.dc.html"','href="{{ home }}"'),('@@LOGO@@',BASE+'logo.webp'))
ft=rep(rd(S+'footer.html'),('<span class="b" style="width:100%;--c:#D83A00">إتمام الطلب</span>','<sc-if value="{{ err }}"><p role="alert" style="color:#B3261E;font-weight:600;margin-bottom:10px">{{ err }}</p></sc-if><a class="b" href="{{ cartUrl }}" style="width:100%;--c:#D83A00">إتمام الطلب</a>'),
('href="Main.dc.html#sections"','href="{{ homeS }}"'),('href="Main.dc.html"','href="{{ home }}"'))
cat=rd(S+'Category.body.html')
i=cat.index('<div style="--v:clamp');j=cat.index('</sc-for></div></div><div class="road"')
line=cat[i:j]+'</sc-for></div>'
cat=cat[:i]+'<sc-if value="{{ bike }}">'+line+'</sc-if><sc-if value="{{ nb }}"><div style="display:flex;align-items:flex-end;justify-content:space-around;gap:20px;margin-top:14px;padding-bottom:18px;overflow:hidden"><sc-for list="{{ arts }}" as="a"><img src="{{ a.cut }}" alt="" style="height:clamp(110px,15cqw,210px);width:auto;max-width:30cqw;object-fit:contain"></sc-for></div></sc-if></div><div class="road"'+cat[j+len('</sc-for></div></div><div class="road"'):]
cat=rep(cat,('<section style="background:#FFC91F;overflow:hidden">','<section style="background:{{ bg }};color:{{ ink }};overflow:hidden">'),('>دراجات</h1>','>{{ title }}</h1>'),('من مقاس 12 لحد 26، مرسومة بحجمها الحقيقي جنب بعض. اضغط على المقاس.','{{ sub }}'),
('clamp(44px,7.4cqw,104px)','clamp(36px,6cqw,84px)'),('min="290" max="750" step="10"','min="{{ lo }}" max="{{ hi }}" step="1"'),('لحد {{ mx }} ريال','لحد {{ mxT }} ريال'),('{{ n }} دراجة من عينة العرض','{{ n }}'),('ما فيه دراجة بهالمواصفات','ما فيه منتج بهالمواصفات'),
('<br>طول {{ p.ht }} سم، {{ p.age }}<br>{{ p.ex }}','<br>{{ p.info }}<br>{{ p.ex }}'),('<div role="group" aria-label="اللون"','<sc-if value="{{ bike }}"><div role="group" aria-label="اللون"'),('</sc-for></div>\n<label for="mx"','</sc-for></div></sc-if>\n<label for="mx"'))
mb=rep(rd(S+'Main.body.html'),('<span>3,850</span>','<span>{{ garP }}</span>'))
pb=rep(rd(S+'Product.body.html'),('href="Main.dc.html#prods"','href="{{ homeP }}"'),('نسخ الوحش الخمس بمتجركم.','نسخ الوحش الخمس.'))
foot,ov=ft.split('</div>\n<div class="ov">')
def fin(b):
    b=b.replace('@@HEADER@@',hd).replace('@@FOOTER@@',ft);b=re.sub(r'@@CARD(?::(.*?))?@@',lambda m:card.replace('@@W@@',m.group(1) or ''),b)
    b=re.sub(r'@@([a-z_]+\d*)@@',lambda m:BASE+m.group(1)+'.webp',b);assert '@@' not in b;return re.sub(r' hint-placeholder-[a-z]+="[^"]*"','',b)
TP={'Main':fin(mb),'Category':fin(cat),'Product':fin(pb),'Top':fin('<div class="r hdr">'+hd+'</div>\n<div class="ov">'+ov),'Foot':fin('<div class="r">'+foot+'</div>')}
json.dump(TP,open(T+'tpl.json','w'),ensure_ascii=False)
subprocess.run(['node',T+'ast.js'],check=True)
css=re.search(r'<style>(.*)</style>',rd(S+'head.html'),re.S).group(1).replace('body{margin:0}','')
css+='\nbutton,a{-webkit-tap-highlight-color:transparent}.ph{background:#fff;box-shadow:inset 0 0 0 1px #E3E6EB}.r.hdr{overflow:visible}'
page='''.s-add-product-toast{display:none!important}
html.tt-full .app-inner,html.tt-full .scroll-to-top,html.tt-native .store-header,html.tt-native .store-footer{display:none!important}
#tt-top{position:sticky;top:0;z-index:50;display:block}#tt-app,#tt-foot{display:block}
html.tt-native{--color-primary:#15171C;--color-primary-dark:#000;--color-primary-light:#3B3F47;--color-title:#15171C;--color-primary-reverse:#fff}
html.tt-native body{--color-primary:#15171C;--color-title:#15171C;font-family:'IBM Plex Sans Arabic',Tahoma,sans-serif!important}
html.tt-native h1,html.tt-native h2{font-family:Alexandria,sans-serif!important;font-weight:900!important;color:#15171C!important}
@media(max-width:900px){html.tt-ready body{padding-bottom:52px}}'''
G=lambda p:'{'+','.join('%s:B+"%s%s.webp"'%(n[1:],p,n[1:]) for n in sorted(names) if re.fullmatch(p+r'\d+',n))+'}'
ids={int(n[1:]):pick[int(n[1:])]['id'] for n in names if re.fullmatch(r'k\d+',n)}
js='/* ترند تويز: تصميم المتجر. مولّد آلياً. */\n(()=>{"use strict";if(window.__tt)return;window.__tt=1;const B='+json.dumps(BASE)+';\nconst CUT='+G('c')+',PH='+G('k')+',SC={'+','.join('%s:B+"%s.webp"'%(n,n) for n in sorted(names) if n[1]=='_')+'},BOX='+json.dumps(BOX)+',IDS='+json.dumps(ids)+',BEAST=["1686809797","1546350265","247354875","1109970298","1871030230"],BLANK="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";\n'
js+=rd(T+'runtime.js')+sh+rd(T+'store.js')+'class Main extends Base{\n'+main+'class Category extends Base{\n'+rd(T+'category.js')+'class Product extends Base{\n'+prod+'const TPL='+rd(T+'ast.json')+';\nconst CSS_TT='+json.dumps(css,ensure_ascii=False)+',CSS_PAGE='+json.dumps(page)+';\n'+rd(T+'boot.js')+'})();\n'
open(OUT+'tt.js','w',encoding='utf8').write(js);print('tt.js',len(js),'chars; images',len(os.listdir(OUT+'img')))
