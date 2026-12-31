const LOW=s=>s.trim().split('.');
const get=(sc,p)=>{let o=sc;for(const k of LOW(p)){if(o==null)return;o=o[k]}return o};
const fill=(s,sc)=>s.replace(/\{\{(.*?)\}\}/g,(_,p)=>{const v=get(sc,p);return v??''});
const EVT=Symbol(),SVG='http://www.w3.org/2000/svg';
function on(e,t,h){(e[EVT]=e[EVT]||{})[t]=h;e.addEventListener(t,x=>e[EVT][t]&&e[EVT][t](x))}
function R(n,sc,to){
 if(typeof n==='string'){to.append(document.createTextNode(fill(n,sc)));return}
 const [t,a,kids]=n;
 if(t==='sc-for'){(get(sc,a.list)||[]).forEach(x=>{const s={...sc,[a.as]:x};kids.forEach(c=>R(c,s,to))});return}
 if(t==='sc-if'){if(get(sc,a.value))kids.forEach(c=>R(c,sc,to));return}
 const e=n[3]?document.createElementNS(SVG,t):document.createElement(t);
 for(const k in a){if(k.startsWith('on')&&k!=='on'){const h=get(sc,a[k]);if(typeof h==='function')on(e,k.slice(2).toLowerCase(),h)}else e.setAttribute(k,fill(a[k],sc))}
 kids.forEach(c=>R(c,sc,e));to.append(e)}
function M(o,n){if(o.nodeType!==n.nodeType||o.nodeName!==n.nodeName)return o.replaceWith(n);if(o.nodeType===3){if(o.data!==n.data)o.data=n.data;return}
 if(n[EVT]){if(!o[EVT]){for(const k in n[EVT])on(o,k,n[EVT][k])}else{for(const k in n[EVT])if(!(k in o[EVT]))on(o,k,n[EVT][k]);Object.assign(o[EVT],n[EVT])}}
 for(const a of [...o.attributes])if(!n.hasAttribute(a.name))o.removeAttribute(a.name);for(const a of n.attributes)if(o.getAttribute(a.name)!==a.value)o.setAttribute(a.name,a.value);
 const A=[...o.childNodes],B=[...n.childNodes];B.forEach((b,i)=>A[i]?M(A[i],b):o.append(b));A.slice(B.length).forEach(x=>x.remove());VAL(o)}
function VAL(o){if((o.nodeName==='SELECT'||o.nodeName==='INPUT')&&o.hasAttribute('value')&&o.value!==o.getAttribute('value'))o.value=o.getAttribute('value')}
const LIVE=new Set();
class DCLogic{
 constructor(p){this.props=p||{}}
 setState(f){this.state=Object.assign({},this.state,typeof f==='function'?f(this.state):f);if(this.$root)this.draw()}
 draw(){const v=this.renderVals(),f=document.createElement('div');this.$tpl.forEach(c=>R(c,v,f));M(this.$root,f);this.$root.querySelectorAll('select,input').forEach(VAL)}
 mount(root,tpl){this.$root=root;this.$tpl=tpl;LIVE.add(this);this.draw();this.componentDidMount&&this.componentDidMount()}
 kill(){LIVE.delete(this);this.componentWillUnmount&&this.componentWillUnmount();this.$root=null}
}
