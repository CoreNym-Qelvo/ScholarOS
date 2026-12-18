import Link from "next/link";
export function Brand(){
  return <Link className="brand" href="/" aria-label="OSSD Hub">
    <span className="brand-mark"><i/><i/><i/><i/></span><span>OSSD Hub</span>
  </Link>;
}
