import Link from "next/link";
import { appName } from "@/lib/brand";

export function Brand({ href = "/" }: { href?: string }){
  return <Link className="brand" href={href} aria-label={appName}>
    <span className="brand-mark"><i/><i/><i/><i/></span><span>{appName}</span>
  </Link>;
}
