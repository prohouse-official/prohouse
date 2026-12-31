// ===== ربط التصميم بمنتجات وسلة المتجر الحقيقية =====
// إذا تغيّرت الأقسام بسلة، عدّل الأرقام هون بس (الرقم اللي بعد حرف c برابط القسم).
const CFG={store:'351517449',cats:{scoot:['2106427508','810733442'],bike:['1180549967'],part:['1870414062'],kscoot:['1707766769'],car:['346587520']},beast:'1686809797'};
const SDK=()=>window.salla;
const BASEURL=()=>{const s=SDK();return ((s&&s.url&&s.url.get&&s.url.get(''))||location.origin+'/').replace(/\/?$/,'/')};
const catUrl=v=>BASEURL()+'-/c'+CFG.cats[v][0];
const homeUrl=h=>BASEURL()+(h||'');
const redraw=()=>LIVE.forEach(i=>i.$root&&i.draw());
const ID=IDS;                       // رقم الصورة -> رقم المنتج بسلة
const KOF=Object.fromEntries(Object.entries(ID).map(([k,v])=>[v,+k]));
const LIVEP={};                     // رقم المنتج -> بيانات حية
const nm=v=>typeof v==='object'&&v?+v.amount:+v;
function take(d){LIVEP[d.id]={price:nm(d.price),url:d.url,ok:d.is_available!==false&&!d.is_out_of_stock,img:d.image&&d.image.url,opts:!!d.has_options}}
const sizeOf=n=>{const m=norm(n).match(/مقاس\s*(\d+)/);return m?+m[1]:0};
const COL=['أزرق','أسود','كحلي','أحمر','أصفر','عنابي','وردي'];
const colOf=n=>/ازرق غامق/.test(norm(n))?'كحلي':COL.find(c=>norm(n).includes(norm(c)))||'';
const DONE={};
function apply(){for(const p of P){if(p.x)continue;const l=LIVEP[ID[p.k]];if(l){p.price=l.price;p.priceT=l.price.toLocaleString('en');p.url=l.url;p.off=!l.ok}}}
function addLive(cat,d){take(d);if(KOF[d.id]!==undefined||P.some(p=>p.k==='x'+d.id)||d.is_available===false||d.is_out_of_stock)return;
 const k='x'+d.id,price=nm(d.price);ID[k]=d.id;PH[k]=(d.image&&d.image.url)||d.original_image;
 P.push({x:1,k,name:d.name,price,cat,size:cat==='bike'?sizeOf(d.name):0,color:colOf(d.name),v:[],priceT:price.toLocaleString('en'),url:d.url,off:false})}
const nap=ms=>new Promise(r=>setTimeout(r,ms));
let QUE=Promise.resolve();                 // طلب واحد بكل مرة، وإذا سلة قالت «خفّف» منستنى ونعيد
const ask=f=>{const run=async()=>{for(let i=0;;i++){try{const r=await f();await nap(250);return r}catch(e){if(i>=4)throw e;await nap(1500*(i+1))}}};const p=QUE.then(run);QUE=p.catch(()=>{});return p};
async function pages(id,cb){let r=await ask(()=>SDK().product.fetch({source:'categories',source_value:[id],per_page:30}));for(let i=0;i<12;i++){(r.data||[]).forEach(cb);apply();redraw();const n=r.cursor&&r.cursor.next;if(!n)break;const x=await ask(()=>SDK().api.request(n));r=Array.isArray(x.data)?x:x.data||{}}}
function loadCat(cat){return DONE[cat]=DONE[cat]||(async()=>{let n=0;for(const id of CFG.cats[cat])await pages(id,d=>{n++;addLive(cat,d)});COUNT[cat]=n;apply();redraw()})().catch(e=>{delete DONE[cat];console.warn('[trendtoys]',cat,e&&e.message||e)})}
const COUNT={};
async function loadBase(){const all=[...new Set([...Object.values(ID),...Object.values(BEAST)])];for(let i=0;i<all.length;i+=20){try{const r=await ask(()=>SDK().product.fetch({source:'selected',source_value:all.slice(i,i+20),per_page:20}));(r.data||[]).forEach(take)}catch(e){}}apply();redraw()}
// السلة
let CART=[],CTOT=0,LASTERR='';
const parseCart=r=>{const c=r&&r.data&&(r.data.cart||r.data);if(!c||!Array.isArray(c.items))return;CART=c.items.map(i=>({id:i.id,pid:String(i.product_id),name:i.product_name||i.name,n:+i.quantity,price:nm(i.price),sum:nm(i.total),img:i.product_image||(i.image&&i.image.url)||''}));CTOT=nm(c.total);LIVE.forEach(x=>x.setState({}))};
const sync=()=>SDK().cart.details().then(parseCart).catch(()=>{CART=[];CTOT=0;redraw()});
async function buy(pid,url){LASTERR='';const l=LIVEP[pid];if(l&&l.opts){location.href=l.url;return false}
 try{await SDK().cart.addItem({id:+pid,quantity:1});await sync();return true}catch(e){const d=e&&e.response&&e.response.data;LASTERR=(d&&d.error&&d.error.message)||'ما قدرنا نضيفه، افتح صفحة المنتج.';if(url||l&&l.url)setTimeout(()=>location.href=url||l.url,900);return false}}
const setQty=(id,n)=>(n>0?SDK().cart.updateItem({id,quantity:n}):SDK().cart.deleteItem(id)).then(()=>{LASTERR=''},e=>{const d=e&&e.response&&e.response.data;LASTERR=(d&&d.error&&d.error.message)||'ما قدرنا نغيّر الكمية.'}).then(sync);
