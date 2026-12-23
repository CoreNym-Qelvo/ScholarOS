import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {cycle,lessonsFor,familyView,reviewInterval,progress,aiResult} from "../src/lib/student";
import {emptyState,profileSchema} from "../src/lib/model";
import {historicalBand,programs} from "../src/lib/admissions";
import {updateProfile} from "../src/server/mutations";

test("school rotation skips weekends and holidays and respects times",()=>{
  const friday="2027-01-08",monday="2027-01-11";
  assert.equal(cycle(friday,monday,[]),"2");
  assert.equal(cycle(friday,"2027-01-09",[]),null);
  assert.equal(cycle(friday,monday,[monday]),null);
  assert.equal(cycle(friday,"2027-01-12",[monday]),"2");
  const rotation={anchor:friday,skip:[],lessons:[{id:randomUUID(),day:"2",course:"Math",start:"09:00",end:"10:00",teacher:"",room:""}]};
  const profile=profileSchema.parse({rotation});
  assert.equal(lessonsFor(profile.rotation,monday).length,1);
  rotation.lessons[0].end="08:00";
  assert.equal(profileSchema.safeParse({rotation}).success,false);
});

test("family access expires, returns only selected fields and cannot be restored with a stale profile",()=>{
  const data=emptyState();
  const share={id:randomUUID(),expires:new Date(Date.now()+60000).toISOString(),grades:true,work:false,study:false};
  data.profile.familyShare=share;
  assert.equal(JSON.stringify(familyView(data)),'{"grades":[]}');
  data.profile.familyShare={...share,expires:"2000-01-01T00:00:00Z"};
  assert.equal(familyView(data),null);
  data.profile.familyShare=null;
  updateProfile(data,{familyShare:share});
  assert.equal(familyView(data),null);
});

test("validated report results and conservative history",()=>{
  assert.equal(aiResult.report.safeParse({courses:[{name:"Math",grade:110,credits:1,code:"MHF4U"}]}).success,false);
  const p=programs[2];
  assert.equal(historicalBand(p.name,p.required,true,92)?.rate,22);
  assert.equal(historicalBand(p.name,"",true,92),null);
  assert.equal(historicalBand(p.name,p.required,true,84),null);
  assert.equal(reviewInterval(0,true),1);
  assert.equal(reviewInterval(1,true),3);
  assert.equal(reviewInterval(120,true),120);
  assert.equal(reviewInterval(120,false),0);
  assert.equal(progress(emptyState()).level,1);
});
