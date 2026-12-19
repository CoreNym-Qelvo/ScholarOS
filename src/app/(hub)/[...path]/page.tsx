import { notFound } from "next/navigation";
import { WorkspacePage } from "@/components/pages";
import { navItems } from "@/lib/navigation";
import { requestLocale } from "@/app/language";

type Props={params:Promise<{path:string[]}>};
export async function generateMetadata({params}:Props) {
  const {path}=await params;
  const page=navItems.find(i=>i.key===path[0]);
  return page ? {title:page[await requestLocale()]} : {};
}
export default async function Page({params}:Props){
  const {path}=await params;
  if (!navItems.some(n=>n.key===path[0]) || path.length>2 || (path.length===2&&!["courses","assignments"].includes(path[0]))) notFound();
  return <WorkspacePage page={path[0]} id={path[1]}/>;
}
