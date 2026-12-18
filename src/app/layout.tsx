import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import { languageName } from "@/lib/language";
import { requestLocale } from "./language";
import "./globals.css";

export const metadata:Metadata={
  title:{default:"OSSD Hub",template:"%s | OSSD Hub"},
  description:"Your Academic Life, Organized.",
};
export default async function Root({children}:{children:React.ReactNode}){
  return <html lang={languageName(await requestLocale())} suppressHydrationWarning><body>{children}</body></html>;
}
