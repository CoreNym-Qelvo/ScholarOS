import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import { appName, pageTitle } from "@/lib/brand";
import { languageName } from "@/lib/language";
import { requestLocale } from "./language";
import "./globals.css";

export const metadata:Metadata={
  applicationName:appName,
  manifest:"/manifest.webmanifest",icons:{apple:"/mark-192.png"},
  title:{default:appName,template:pageTitle("%s")},
  description:"Your Academic Life, Organized.",
};
export default async function Root({children}:{children:React.ReactNode}){
  return <html lang={languageName(await requestLocale())} suppressHydrationWarning><body>{children}</body></html>;
}
