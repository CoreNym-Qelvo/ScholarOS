import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import test,{after} from "node:test";

const root=mkdtempSync(join(tmpdir(),"scholar-dual-google-"));
for(const [key,value] of Object.entries({
  OSSD_DATA_DIR:root,DATABASE_URL:"",OSSD_LOCAL_POSTGRES:"0",VERCEL:"",
  NEXT_PUBLIC_SUPABASE_URL:"",NEXT_PUBLIC_SUPABASE_ANON_KEY:"",SUPABASE_SERVICE_ROLE_KEY:"",
  APP_URL:"http://localhost:3000",GOOGLE_CALENDAR_CLIENT_ID:"test",GOOGLE_CALENDAR_CLIENT_SECRET:"test",
})) process.env[key]=value;

const ready=(async()=>{
  const {sqlite}=await import("../src/server/db");
  const localAuth=await import("../src/server/local-auth");
  const accounts=await import("../src/server/google-accounts");
  const classroom=await import("../src/server/classroom");
  const model=await import("../src/lib/model");
  const calendar=await import("../src/server/calendar-google");
  function makeUser(email="me@example.test"){
    const id=randomUUID();
    sqlite().prepare("insert into accounts(id,email,name,created_at) values(?,?,?,?)").run(id,email,"Student",Date.now());
    return {id,email,name:"Student",guest:false};
  }
  return {sqlite,localAuth,accounts,classroom,model,calendar,makeUser};
})();

after(async()=>{(await ready).sqlite().close();rmSync(root,{recursive:true,force:true});});

type ClassroomFeed=Parameters<typeof import("../src/server/classroom").importFeed>[2][number];
const personal={sub:"personal-sub",email:"me@example.test"};
const school={sub:"school-sub",email:"student@school.edu",hostedDomain:"school.edu"};
const failure=(code:string)=>(error:unknown)=>error instanceof Error&&"code" in error&&error.code===code;

test("personal sign-in and Calendar accept Workspace accounts and enforce the same Google sub; Classroom accepts any account",async()=>{
  const {accounts,localAuth,makeUser}=await ready;
  const user=makeUser();
  await localAuth.linkGoogleIdentity(user.id,personal.sub,personal.email);
  const workspacePersonal={...personal,email:"me@school.edu",hostedDomain:"school.edu"};
  assert.equal(await accounts.assertPersonalCalendarAccount(user,workspacePersonal),undefined);
  await assert.rejects(accounts.assertPersonalCalendarAccount(user,{...personal,sub:"another-personal"}),failure("account-mismatch"));
  assert.equal(await accounts.assertPersonalCalendarAccount(user,personal),undefined);
  assert.equal(accounts.assertStudentClassroomAccount(user,personal),undefined);
  assert.equal(accounts.assertStudentClassroomAccount(user,{...school,sub:personal.sub}),undefined);
  assert.equal(accounts.assertStudentClassroomAccount(user,school),undefined);
  assert.equal(accounts.assertStudentClassroomAccount(user,{sub:"another-personal",email:"other@gmail.com"}),undefined);
});

test("service account metadata follows the Classroom account without touching login identity",async()=>{
  const {accounts,localAuth,makeUser}=await ready;
  const user=makeUser("owner@example.test");
  await localAuth.linkGoogleIdentity(user.id,"owner-personal-sub",personal.email);
  await accounts.saveGoogleServiceAccount(user,"classroom",school);
  const saved=await accounts.getGoogleServiceAccount(user,"classroom");
  assert.equal(saved?.sub,school.sub);
  assert.equal(saved?.email,school.email);
  assert.equal(saved?.hostedDomain,school.hostedDomain);
  assert.equal(saved?.lastSyncedAt,null);
  await accounts.recordGoogleSync(user,"classroom","admin-restricted");
  assert.equal((await accounts.getGoogleServiceAccount(user,"classroom"))?.syncError,"admin-restricted");
  await accounts.recordGoogleSync(user,"classroom",null);
  const synced=await accounts.getGoogleServiceAccount(user,"classroom");
  assert.ok(synced?.lastSyncedAt);
  await accounts.saveGoogleServiceAccount(user,"classroom",school);
  assert.equal((await accounts.getGoogleServiceAccount(user,"classroom"))?.lastSyncedAt,synced.lastSyncedAt);
  const replacement={...school,sub:"school-sub-2",email:"new@school.edu"};
  await accounts.saveGoogleServiceAccount(user,"classroom",replacement);
  const replaced=await accounts.getGoogleServiceAccount(user,"classroom");
  assert.equal(replaced?.sub,replacement.sub);
  assert.equal(replaced?.lastSyncedAt,null);
  assert.equal(replaced?.syncError,null);
  assert.equal(accounts.googleAccountErrorCode(new accounts.GoogleAccountError("failed","test")),"failed");
  await accounts.clearGoogleServiceAccount(user,"classroom");
  assert.equal(await accounts.getGoogleServiceAccount(user,"classroom"),null);
});

test("Google sign-in can persist a Workspace account as the personal Calendar identity",async()=>{
  const {localAuth,calendar,makeUser}=await ready;
  const user=makeUser("calendar@example.test");
  await localAuth.linkGoogleIdentity(user.id,"calendar-personal-sub","me@school.edu");
  await calendar.saveGoogleRefreshToken(user,"refresh-token",{sub:"calendar-personal-sub",email:"me@school.edu",hostedDomain:"school.edu"});
  const status=await calendar.googleStatus(user);
  assert.equal(status.connected,true);
  assert.equal(status.accountEmail,"me@school.edu");
});

test("Classroom import stores submission state and assigned grade separately from local progress",async()=>{
  const {classroom,model}=await ready;
  const owner=randomUUID(),courseId=randomUUID(),now=new Date().toISOString();
  const state=model.emptyState();
  state.courses.push({...model.schemas.courses.parse({code:"ENG4U",name:"English"}),id:courseId,createdAt:now,updatedAt:now});
  const work:ClassroomFeed["work"][number]={id:"W1",title:"Essay",maxPoints:50,submission:{id:"S1",state:"TURNED_IN",late:false},
    dueDate:{year:2028,month:1,day:20},dueTime:{hours:14,minutes:30,seconds:0}};
  const feed:ClassroomFeed[]=[{remote:"C1",courseId,work:[work],materials:[]}];
  assert.deepEqual(classroom.importFeed(state,owner,feed),{notes:0,assignments:1});
  const imported=state.assignments[0];
  assert.equal(imported.status,"Not Started");
  assert.deepEqual(imported.classroom,{state:"TURNED_IN",late:false,assignedGrade:null,maxPoints:50});
  imported.status="In Progress";
  assert.deepEqual(classroom.importFeed(state,owner,feed),{notes:0,assignments:0});
  work.submission={id:"S1",state:"RETURNED",late:true,assignedGrade:42};
  assert.deepEqual(classroom.importFeed(state,owner,feed),{notes:0,assignments:1});
  assert.equal(state.assignments[0].status,"In Progress");
  assert.deepEqual(state.assignments[0].classroom,{state:"RETURNED",late:true,assignedGrade:42,maxPoints:50});
});

test("bound Classroom courses sync course state and exam/quiz types",async()=>{
  const {classroom,model}=await ready;
  const owner=randomUUID(),courseId=randomUUID(),now=new Date().toISOString();
  const state=model.emptyState();
  state.courses.push({...model.schemas.courses.parse({code:"SCH4U",name:"Chemistry",status:"Not Started"}),id:courseId,createdAt:now,updatedAt:now});
  const feed:ClassroomFeed[]=[{
    remote:"C2",courseId,courseState:"ACTIVE",materials:[],work:[
      {id:"W1",title:"Unit 1 quiz",workType:"ASSIGNMENT",dueDate:{year:2028,month:3,day:4},dueTime:{hours:9,minutes:0,seconds:0}},
      {id:"W2",title:"Midterm Exam",workType:"ASSIGNMENT",dueDate:{year:2028,month:3,day:5},dueTime:{hours:9,minutes:0,seconds:0}},
      {id:"W3",title:"Chapter 2 review",workType:"MULTIPLE_CHOICE_QUESTION",dueDate:{year:2028,month:3,day:6},dueTime:{hours:9,minutes:0,seconds:0}},
    ],
  }];
  assert.deepEqual(classroom.importFeed(state,owner,feed),{notes:0,assignments:3});
  assert.equal(state.courses[0].status,"In Progress");
  assert.deepEqual(state.assignments.map(a=>a.type).sort(),["Exam","Quiz","Quiz"]);
  assert.equal(classroom.classroomAssignmentType({title:"Final Exam"}),"Exam");
  assert.equal(classroom.classroomAssignmentType({title:"Weekly check",workType:"SHORT_ANSWER_QUESTION"}),"Quiz");
  assert.equal(classroom.classroomAssignmentType({title:"Essay draft"}),"Assignment");
  feed[0].courseState="ARCHIVED";
  assert.deepEqual(classroom.importFeed(state,owner,feed),{notes:0,assignments:0});
  assert.equal(state.courses[0].status,"Completed");
  feed[0].courseState="PROVISIONED";
  assert.deepEqual(classroom.importFeed(state,owner,feed),{notes:0,assignments:0});
  assert.equal(state.courses[0].status,"Not Started");
});

test("Classroom client reads own submissions and maps Classroom API failures",async t=>{
  const {classroom,model}=await ready;
  let mode:"ok"|"admin"|"denied"|"reauth"="ok";
  t.mock.method(globalThis,"fetch",async(input:string)=>{
    const url=new URL(input);
    if(mode==="reauth")return new Response("expired",{status:401});
    if(mode==="denied")return new Response(JSON.stringify({error:{message:"The caller does not have permission"}}),{status:403});
    if(mode==="admin")return new Response("Admin policy restricted Classroom API access",{status:403});
    if(url.pathname.endsWith("/courses")){
      assert.deepEqual(url.searchParams.getAll("courseStates").sort(),["ACTIVE","ARCHIVED","PROVISIONED"]);
      return Response.json({courses:[{id:"C1",name:"Physics",section:"A",room:"301",courseState:"ACTIVE",alternateLink:"https://classroom.google.com/c/C1"}]});
    }
    if(url.pathname.endsWith("/courses/C1/courseWork"))return Response.json({courseWork:[{
      id:"W1",title:"Lab",maxPoints:20,dueDate:{year:2028,month:2,day:1},dueTime:{hours:11,minutes:0},
    }]});
    if(url.pathname.endsWith("/courses/C1/courseWork/W1/studentSubmissions")){
      assert.equal(url.searchParams.get("userId"),"me");
      return Response.json({studentSubmissions:[{id:"S1",state:"RETURNED",late:false,assignedGrade:18}]});
    }
    if(url.pathname.endsWith("/courses/C1/courseWorkMaterials"))return Response.json({courseWorkMaterial:[]});
    throw new Error("unexpected Classroom URL: "+url.href);
  });
  const signal=new AbortController().signal;
  const client=classroom.classroomClient("token",signal);
  const courses=await client.courses();
  assert.equal(courses[0].section,"A");
  assert.equal(courses[0].room,"301");
  const owner=randomUUID(),courseId=randomUUID(),now=new Date().toISOString();
  const state=model.emptyState();
  state.courses.push({...model.schemas.courses.parse({code:"SPH3U",name:"Physics"}),id:courseId,createdAt:now,updatedAt:now});
  const feeds=await client.feeds({C1:courseId},[{id:"C1",courseState:"ARCHIVED"}]);
  classroom.importFeed(state,owner,feeds);
  assert.equal(state.courses[0].status,"Completed");
  assert.equal(state.assignments[0].classroom?.assignedGrade,18);
  assert.equal(state.assignments[0].classroom?.state,"RETURNED");
  mode="admin";
  await assert.rejects(client.courses(),failure("admin-restricted"));
  mode="denied";
  await assert.rejects(client.courses(),failure("access-denied"));
  mode="reauth";
  await assert.rejects(client.courses(),failure("reauth"));
});

test("Google userinfo normalizes Workspace accounts and rejects unverified email",async t=>{
  const {accounts}=await ready;
  t.mock.method(globalThis,"fetch",async()=>Response.json({
    sub:"school-sub",email:"Student@School.EDU",email_verified:true,hd:"School.EDU",
  }));
  assert.deepEqual(await accounts.googleAccountProfile("token"),{sub:"school-sub",email:"student@school.edu",hostedDomain:"school.edu"});
  t.mock.method(globalThis,"fetch",async()=>Response.json({sub:"x",email:"x@example.test",email_verified:false}));
  await assert.rejects(accounts.googleAccountProfile("token"),/Verify the email/);
});


test("Google token failures distinguish expired grants from Workspace administrator restrictions",async t=>{
  const {calendar}=await ready;
  t.mock.method(globalThis,"fetch",async(_input:string,init?:RequestInit)=>{
    const form=new URLSearchParams(String(init?.body));
    if(form.get("refresh_token")==="expired")return Response.json({error:"invalid_grant"},{status:400});
    return Response.json({error:"admin_policy_enforced"},{status:403});
  });
  const config={clientId:"client",clientSecret:"secret",redirect:"http://localhost/callback"};
  await assert.rejects(
    calendar.tokenRequest(config,{grant_type:"refresh_token",refresh_token:"expired"},undefined,"Google Classroom"),
    (error:unknown)=>failure("reauth")(error)&&/Reconnect Google Classroom/.test((error as Error).message),
  );
  await assert.rejects(calendar.tokenRequest(config,{grant_type:"authorization_code",code:"denied"}),failure("admin-restricted"));
});

test("Classroom native consent asks Google to show the account chooser",async()=>{
  const {calendar,makeUser}=await ready;
  const user=makeUser("chooser@example.test");
  const {url}=calendar.beginNativeGoogleConsent(user,{
    clientId:"client",clientSecret:"secret",redirect:"http://localhost/api/classroom",
  },"openid email classroom.courses.readonly","classroom","select_account consent");
  const query=new URL(url).searchParams;
  assert.equal(query.get("prompt"),"select_account consent");
  assert.equal(query.get("redirect_uri"),"http://localhost/api/classroom");
});
