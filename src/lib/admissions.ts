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
