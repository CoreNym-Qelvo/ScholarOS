export const programs=[
  ...["Chemical","Civil","Computer","Electrical","Mechanical","Mechatronics","Software"].map(field=>({
    name:"Waterloo · "+field+" Engineering", required:"ENG4U MHF4U MCV4U SPH4U SCH4U",
    url:"https://uwaterloo.ca/engineering/future-students/applying/admission-requirements", include:true
  })),
  {name:"Toronto Metropolitan · Computer Science",required:"ENG4U/EAE4U MHF4U SPH4U/SCH4U/SBI4U MCV4U/MDM4U",
    url:"https://ouinfo.ca/program/sab/", include:false}
];

export function topSix(marks:{code:string;grade:number|null}[],required:string,include:boolean){
  const ranked=marks.flatMap(({code,grade})=>{
    const key=code.trim().toUpperCase().slice(0,5);
    return grade!==null && /^[A-Z]{3}4[UM]$/.test(key)?[{code:key,grade}]:[];
  }).sort((a,b)=>b.grade-a.grade);
  const unique=ranked.filter((m,i)=>ranked.findIndex(o=>o.code===m.code)===i);
  const selected:typeof unique=[];
  const missing:string[]=[];
  for(const group of required.toUpperCase().split(/[\s,]+/).filter(Boolean)){
    const match=unique.find(m=>group.split("/").includes(m.code)&&!selected.includes(m));
    if(match)selected.push(match);
    else missing.push(group);
  }
  const six=(include?[...selected,...unique.filter(m=>!selected.includes(m))]:unique).slice(0,6);
  const average=six.length===6&&(!include||(!missing.length&&selected.length<=6))?
    six.reduce((n,m)=>n+m.grade,0)/6:null;
  return {six,missing,average};
}

// Ontario secondary school applicants in the 2022 cycle, grouped as in Waterloo's 2023 brochure.
export const waterlooHistory="https://uwaterloo.ca/engineering/sites/default/files/uploads/documents/2023_uwaterloo_engineering_admissions_brochure.pdf#page=33";
export function historicalBand(name:string,required:string,include:boolean,average:number|null){
  const program=programs.find(p=>p.name===name&&p.include&&p.required===required);
  if(!program||!include||average===null||average<85)return null;
  const rates=name.includes("Software")?[2,11,29]:/Chemical|Civil/.test(name)?[17,62,90]:[2,22,66];
  const index=average>=95?2:average>=90?1:0;
  return {band:["85–<90","90–<95","95+"][index],rate:rates[index]};
}
