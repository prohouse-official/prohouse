// ===== تشغيل: أي صفحة بتاخد أي تصميم =====
const MAKE={home:()=>[new Main({}),TPL.Main],cat:c=>[new Category({cat:c}),TPL.Category],beast:()=>[new Product({}),TPL.Product]};
function route(){const u=location.pathname.replace(/\/+$/,'')+'/',b=new URL(BASEURL(),location.origin).pathname;
 if(u===b)return['home'];let m=u.match(/\/c(\d+)\/$/);if(m){const c=Object.keys(CFG.cats).find(k=>CFG.cats[k].includes(m[1]));return c?['cat',c]:['native']}
 m=u.match(/\/p(\d+)\/$/);if(m&&m[1]===CFG.beast)return['beast'];return['native']}
function host(id,before){const h=document.createElement('div');h.id=id;h.dir='rtl';h.lang='ar';const s=h.attachShadow({mode:'open'}),st=document.createElement('style');st.textContent=CSS_TT;const r=document.createElement('div');s.append(st,r);h.$r=r;const H=document.documentElement;before?H.insertBefore(h,document.body):H.append(h);return h}
let hosts=[],inst=[],cur='';
const clear=()=>{inst.forEach(i=>i.kill());hosts.forEach(h=>h.remove());inst=[];hosts=[]};
function start(){const r=route(),key=r.join('/');if(key===cur&&hosts.every(h=>h.isConnected))return;cur=key;clear();const E=document.documentElement;
 E.classList.toggle('tt-full',r[0]!=='native');E.classList.toggle('tt-native',r[0]==='native');
 const put=(id,before,[i,t])=>{const h=host(id,before);hosts.push(h);inst.push(i);i.mount(h.$r,t);return h};
 if(r[0]==='native'){put('tt-top',true,[new Shell({}),TPL.Top]);put('tt-foot',false,[new Shell({}),TPL.Foot])}
 else{const h=put('tt-app',true,MAKE[r[0]](r[1]));if(location.hash.length>1){const t=h.shadowRoot.getElementById(location.hash.slice(1));t&&setTimeout(()=>t.scrollIntoView(),300)}}
 E.classList.add('tt-ready');sync()}
class Shell extends Base{renderVals(){return this.common()}}
const G=document.createElement('style');G.textContent=CSS_PAGE;document.head.append(G);
const F=document.createElement('link');F.rel='stylesheet';F.href='https://fonts.googleapis.com/css2?family=Alexandria:wght@500;700;800;900&family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&display=swap';document.head.append(F);
let tries=0;const wait=()=>{const s=SDK();if(s&&s.product&&s.cart&&document.body&&document.querySelector('.app-inner')){
  try{start()}catch(e){console.error('[trendtoys]',e);clear();document.documentElement.classList.remove('tt-full','tt-native')}
  loadBase();try{s.cart.event.onUpdated(()=>{clearTimeout(wait.t);wait.t=setTimeout(sync,400)})}catch(e){}
  setInterval(()=>{try{start()}catch(e){}},700);return}
 if(tries++<80)setTimeout(wait,150)};
wait();
