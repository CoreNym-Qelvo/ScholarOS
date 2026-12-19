import Link from "next/link";
import { ArrowUpRight, ExternalLink, GraduationCap } from "lucide-react";
import { formatDate, today } from "@/lib/dates";
import { useHub } from "@/lib/store";

export function SchoolWebsite({ url }: { url?: string }) {
  const { t } = useHub();
  return url ? <a className="acad-website acad-link" href={url} rel="noopener noreferrer" target="_blank">
    {t("School website","学校官网")}<ExternalLink size={13}/>
  </a> : null;
}

export function AcademicProfile({ graduation = false }: { graduation?: boolean }) {
  const { t, data:{profile} } = useHub();
  const { schoolName, schoolType, schoolWebsite, program, currentGrade, enrollmentDate, expectedGraduation,
    schoolRequirements, locale, timezone } = profile;
  const type = {
    online:t("Online school","线上学校"), physical:t("In-person school","线下学校"),
    other:t("Other school","其他学校"), "":"",
  }[schoolType];
  const details = [schoolName,type,program,currentGrade && t(`Grade ${currentGrade}`,`${currentGrade} 年级`)].filter(Boolean);
  const dateLabel = (value:string) => formatDate(value,timezone,locale);
  const daysLeft = expectedGraduation && Math.round((Date.parse(expectedGraduation)-Date.parse(today(timezone)))/86400000);
  return <section className="acad-profile">
    <div className="acad-toolbar">
      <Link href="/settings?tab=academic" className="row acad-link">
        <GraduationCap size={18}/>{t("My Academic Profile","我的学业资料")}<ArrowUpRight size={14}/>
      </Link>
      <div className="acad-wrap acad-hint">
        {details.length > 0 && <span>{details.join(" · ")}</span>}
        <SchoolWebsite url={schoolWebsite}/>
      </div>
    </div>
    {graduation && <>
      {(enrollmentDate || expectedGraduation) && <dl className="acad-data">
        {enrollmentDate && <div><dt>{t("Enrollment date","入学日期")}</dt><dd>{dateLabel(enrollmentDate)}</dd></div>}
        {expectedGraduation && <div>
          <dt>{t("Expected graduation","预计毕业日期")}</dt>
          <dd>{dateLabel(expectedGraduation)}</dd>
        </div>}
        {typeof daysLeft === "number" && <div>
          <dt>{t("Time to expected graduation","距预计毕业日期")}</dt>
          <dd>{daysLeft < 0 ? t("Date passed","已过预计日期") : daysLeft === 0 ? t("Today","今天") :
            t(`${daysLeft} ${daysLeft === 1 ? "day" : "days"}`,`${daysLeft} 天`)}</dd>
        </div>}
      </dl>}
      {schoolRequirements.trim() && <div>
        <h3>{t("School requirements","学校课程要求")}</h3>
        <p className="acad-pre acad-hint">{schoolRequirements}</p>
      </div>}
    </>}
  </section>;
}
