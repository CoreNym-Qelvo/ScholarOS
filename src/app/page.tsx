import { redirect } from "next/navigation";
import { currentUser } from "@/server/auth";
import { localMode } from "@/server/config";
import { requestLocale } from "./language";

export default async function Home(){
  if(await currentUser()) redirect("/dashboard");
  if (!localMode) redirect("/login");
  redirect(await requestLocale() === "zh" ? "/api/auth/guest?locale=zh" : "/api/auth/guest");
}
