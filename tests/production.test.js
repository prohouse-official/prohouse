// Run with node tests/production.test.js. No network, credentials or stock mutations.
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const day="2027-01-03",branches=["الروضة","الشاطئ","عبداللطيف جميل"];
const ctx={
  Handover:{orderDay:()=>day},branchList:()=>branches,
  document:{querySelectorAll:()=>[]},chefNormName:s=>s
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname+"/../js/production.js","utf8"),ctx);
const api=vm.runInContext("({prodMerge,prodParse,prodCategory,prodChickenOutput,prodStats,prodGroups,prodLineDone,prodNeed,prodWithExtras})",ctx);
const {prodMerge,prodParse,prodCategory,prodChickenOutput,prodStats,prodGroups,prodLineDone,prodNeed,prodWithExtras}=api;
const dish=(name,requests)=>({key:"دجاج|"+name,category:"دجاج",name,perBranch:
  Object.fromEntries(requests.map((qty,i)=>[branches[i],{num:{unit:"جم",qty}}]))});
const a=dish("تندر",[3000,1000,500]),b=dish("باربكيو",[1000,500]);
const field=(line,v,i)=>({line,key:line.key,unit:"جم",v:prodParse(v),b:branches[i]});
const lines=[a,b];
assert.equal(prodParse("١٥٠٠"),1500);
assert.equal(prodParse("4,500"),4500);
assert.equal(prodParse("٠٫٥"),0.5);
assert.equal(prodParse(""),undefined);
for(const v of ["-1","1e4","12a","1.1234"])assert(Number.isNaN(prodParse(v)));
vm.runInContext('prodLeft["الروضة|دجاج|تندر"]=500',ctx);
assert.equal(prodNeed(a,"الروضة").need,2500);
const old={legacy:{x:1}};
const weights=prodMerge(old,old,[field(a,4500),field(b,1500)]);
assert.equal(prodCategory(lines,weights,"جم").total,6000);
assert(!prodLineDone(weights,a));
assert.equal(prodCategory(lines,weights,"جم").left,null);
const all=prodMerge(weights,weights,[field(a,2500,0),field(a,1000,1),field(a,500,2),field(b,1000,0),field(b,500,1)]);
assert.equal(all.legacy.x,1);
assert.equal(prodStats(a,all[a.key],prodGroups(a)[0]).left,500);
assert(prodLineDone(all,a));
ctx.lines=lines;ctx.all=all;
vm.runInContext('prodLines=lines;prodSaved={date:prodDate,items:all}',ctx);
assert.equal(prodChickenOutput(day).total,6000);
assert.equal(prodChickenOutput(day).left,500);
assert.equal(prodChickenOutput("2027-01-02"),null);
assert.throws(()=>prodMerge(all,all,[field(a,4000,0)]),/أكبر/);
assert.throws(()=>prodMerge(all,all,[field(a,"")]),/أولًا/);
const edited=prodMerge(all,all,[field(a,2400,0)]);
assert.equal(prodCategory(lines,edited,"جم").left,600);
assert.throws(()=>prodMerge(all,edited,[field(a,2300,0)]),/آخر/);
assert.equal(prodMerge(all,edited,[field(a,300,2)])[a.key]["الروضة"],2400);
assert.equal(prodWithExtras([a],all).length,2);
const zero=prodMerge({},null,[field(b,0),field(b,0,0),field(b,0,1)]);
assert(prodLineDone(zero,b));
const mixed=dish("آخر",[300,2]);
mixed.perBranch["الشاطئ"].num.unit="1/3";
assert.equal(prodGroups(mixed).length,2);
assert.equal(prodStats(mixed,{__cooked:{"جم":400},"الروضة":300,"الشاطئ":2},prodGroups(mixed)[0]).left,100);
console.log("Production tests passed");
