import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import test from "node:test";
import {topSix} from "../src/lib/admissions";
import {emptyState,schemas} from "../src/lib/model";
import {importFeed} from "../src/server/classroom";
import {scheduleStudy} from "../src/lib/calendar-planner";

test("Top 6 handles school suffixes, repeats, alternatives and missing prerequisites",()=>{
  const marks=["ENG4U1","ENG4U","MHF4U","MCV4U","SCH4U","SBI4U","ICS4U","AVI4M","MCR3U"]
    .map((code,i)=>({code,grade:70+i}));
  assert.equal(topSix(marks,"ENG4U",true).six[0].grade,71);
  assert.equal(topSix(marks,"ENG4U",false).six.some(m=>m.code==="ENG4U"),false);
  assert.equal(topSix(marks,"SPH4U",true).average,null);
  assert.equal(topSix(marks,"SPH4U/SBI4U",true).six[0].code,"SBI4U");
});

test("Classroom updates deadlines, protects edits and deduplicates imports",()=>{
  const state=emptyState(),owner=randomUUID(),courseId=randomUUID();
  const now=new Date().toISOString();
  state.courses.push({...schemas.courses.parse({code:"ENG4U",name:"English",targetGrade:90}),id:courseId,createdAt:now,updatedAt:now});
  const work={id:"1",title:"Essay",dueDate:{year:2028,month:1,day:20},dueTime:{hours:14,minutes:30,seconds:0}};
  const material={id:"2",title:"Guide",description:"Read this"};
  const feed=[{remote:"1",courseId,work:[work],materials:[material]}];
  assert.deepEqual(importFeed(state,owner,feed),{notes:1,assignments:1});
  assert.deepEqual(importFeed(state,owner,feed),{notes:0,assignments:0});
  state.notes[0].content="My draft";
  state.assignments[0].status="In Progress";
  work.dueDate.day++;
  material.description="Changed";
  assert.deepEqual(importFeed(state,owner,feed),{notes:0,assignments:1});
  assert.equal(state.notes[0].content,"My draft");
  assert.equal(state.assignments[0].dueDate,"2028-01-21T14:30:00.000Z");
  assert.equal(state.assignments[0].status,"In Progress");
  state.grades.push({...schemas.grades.parse({title:"Test",courseId,score:70,weight:10}),id:randomUUID(),createdAt:now,updatedAt:now});
  const preview=scheduleStudy(state,{days:7,start:"12:00",end:"18:00",minutes:Array(7).fill(180)},"2028-01-17T12:00:00Z",[],[
    {key:"concept:"+randomUUID(),title:"Grammar",difficulty:"Medium",type:"Quiz",minutes:20,courseId,due:"2028-01-19T12:00:00Z"}
  ]);
  assert.equal(preview.blocks[0].type,"Review");
  assert.equal(preview.blocks.reduce((n,b)=>n+(Date.parse(b.endAt)-Date.parse(b.startAt))/60000,0),95);
});
