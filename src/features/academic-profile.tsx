"use client";

import { Field } from "@/components/ui";
import { gradeLevels, profileSchema, schoolTypes, type Profile } from "@/lib/model";
import { useHub } from "@/lib/store";
import "./academic-profile.css";

type Translate = (en: string, zh: string) => string;
type ProfileIssue = { path: PropertyKey[]; message: string; code: string };

export function profileError(issue: ProfileIssue, t: Translate) {
  switch (issue.path[0]) {
    case "schoolWebsite":
      return t("Enter a school website starting with http:// or https://.", "学校官网请输入以 http:// 或 https:// 开头的有效网址。");
    case "expectedGraduation":
      return issue.code === "custom"
        ? t("Expected graduation cannot be before enrollment.", "预计毕业日期不能早于入学日期。")
        : t("Check your expected graduation date.", "请检查预计毕业日期。");
    case "birthDate": return t("Enter a valid date of birth on or before today.", "请填写有效的出生日期，不能晚于今天。");
    case "enrollmentDate": return issue.code === "custom"
      ? t("Enrollment cannot be before birth.", "入学日期不能早于出生日期。")
      : t("Check your enrollment date.", "请检查入学日期。");
    case "name": return t("Enter your display name.", "请输入昵称。");
    case "dailyGoal": return t("Enter a daily goal of 1 to 1,440 minutes.", "每日目标应在 1 到 1440 分钟之间。");
    case "weeklyGoal": return t("Enter a weekly goal of 0 to 168 hours.", "每周目标应在 0 到 168 小时之间。");
    default: return t(issue.message, "请检查填写的资料。");
  }
}

export function AcademicFields({ profile, change, setup = false, showErrors = false }: {
  profile: Profile;
  change: (patch: Partial<Profile>) => void;
  setup?: boolean;
  showErrors?: boolean;
}) {
  const { t, data } = useHub();
  const types = {
    online: t("Online School", "线上学校"),
    physical: t("Physical School", "线下学校"),
    other: t("Other", "其他"),
  };
  const schools = [...new Set(data.courseTemplates.map(item => item.school))];
  function selectSchool(schoolName: string) {
    const template = data.courseTemplates.find(item=>item.school===schoolName && item.schoolWebsite);
    change(!setup && template && !profile.schoolWebsite
      ? {schoolName, schoolWebsite:template.schoolWebsite} : {schoolName});
  }
  const issues = showErrors ? profileSchema.safeParse(profile).error?.issues : undefined;
  const issue = (key: keyof Profile) => issues?.find(i => i.path[0] === key);
  const feedback = (key: keyof Profile) => {
    const problem = issue(key);
    return problem && <small role="alert" id={`${key}-error`} className="profile-error">{profileError(problem, t)}</small>;
  };
  const validation = (key: keyof Profile) => issue(key)
    ? { "aria-invalid": true, "aria-describedby": `${key}-error` } : {};

  return <div className="form-grid academic-fields">
    <Field label={t("School Name", "学校名称")} full={setup}>
      <input name="schoolName" value={profile.schoolName} onChange={e=>selectSchool(e.target.value)}
        list={schools.length ? "profile-schools" : undefined} maxLength={160} autoComplete="organization"
        placeholder={t("Enter school name", "填写学校名称")}/>
      {!!schools.length && <datalist id="profile-schools">{schools.map(school=><option value={school} key={school}/>)}</datalist>}
    </Field>
    <Field label={t("School Type", "学校类型")}>
      <select name="schoolType" value={profile.schoolType} onChange={e=>change({schoolType:e.target.value as Profile["schoolType"]})}>
        <option value="">{t("Select school type", "选择学校类型")}</option>
        {schoolTypes.map(value=><option key={value} value={value}>{types[value]}</option>)}
      </select>
    </Field>
    {!setup && <div className="field full">
      <Field label={t("School Website", "学校官网")}>
        <input name="schoolWebsite" type="url" value={profile.schoolWebsite} {...validation("schoolWebsite")}
          onChange={e=>change({schoolWebsite:e.target.value})} placeholder="https://" maxLength={2048}/>
      </Field>
      {feedback("schoolWebsite")}
    </div>}
    <Field label={t("Program", "学习项目")}>
      <input name="program" value={profile.program} onChange={e=>change({program:e.target.value})} maxLength={160}/>
    </Field>
    <Field label={<>{t("Current Grade", "当前年级")} <small aria-hidden="true" className="muted">{t("Recommended", "建议填写")}</small></>}>
      <select name="currentGrade" value={profile.currentGrade} onChange={e=>change({currentGrade:e.target.value as Profile["currentGrade"]})}>
        <option value="">{t("Select grade", "选择年级")}</option>
        {gradeLevels.map(value=><option key={value} value={value}>{t(`Grade ${value}`, `${value} 年级`)}</option>)}
      </select>
    </Field>
    {!setup && <div className="field">
      <Field label={t("Enrollment Date", "入学日期")}>
        <input name="enrollmentDate" type="date" value={profile.enrollmentDate} {...validation("enrollmentDate")}
          onChange={e=>change({enrollmentDate:e.target.value})}/>
      </Field>
      {feedback("enrollmentDate")}
    </div>}
    <div className="field">
      <Field label={t("Expected Graduation", "预计毕业日期")}>
        <input name="expectedGraduation" type="date" value={profile.expectedGraduation} {...validation("expectedGraduation")}
          onChange={e=>change({expectedGraduation:e.target.value})}/>
      </Field>
      {feedback("expectedGraduation")}
    </div>
    {!setup && <Field label={t("School Course Requirements", "学校课程要求")} full>
      <textarea name="schoolRequirements" value={profile.schoolRequirements} rows={3} maxLength={16000}
        onChange={e=>change({schoolRequirements:e.target.value})}/>
    </Field>}
  </div>;
}
