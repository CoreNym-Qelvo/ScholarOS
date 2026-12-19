import { z } from "zod";
import { today } from "./dates";

export const defaultTimezone = "Asia/Shanghai";

// Both dates are ISO calendar dates. A Feb 29 birthday advances on March 1 in a non-leap year.
export function ageOn(birthDate: string, day: string) {
  if (!birthDate || birthDate > day) return undefined;
  return Number(day.slice(0, 4)) - Number(birthDate.slice(0, 4)) - Number(day.slice(5) < birthDate.slice(5));
}

export function fullName({ firstName, lastName }: { firstName: string; lastName: string }) {
  const han = /^\p{Script=Han}+$/u;
  return han.test(firstName) && han.test(lastName) ? lastName + firstName : firstName + " " + lastName;
}

export function registrationSchema(locale = "en", day = today(defaultTimezone)) {
  const t = (en: string, zh: string) => locale === "zh" ? zh : en;
  const ageError = t("Enter your age in whole years.", "请填写整数年龄。");
  return z.object({
    firstName: z.string().trim().min(1, t("Enter your first name.", "请填写名。")).max(180),
    lastName: z.string().trim().min(1, t("Enter your last name.", "请填写姓。")).max(180),
    birthDate: z.iso.date(t("Enter your date of birth.", "请填写出生日期。"))
      .refine(date => date <= day, t("Date of birth cannot be in the future.", "出生日期不能晚于今天。")),
    age: z.preprocess(value => typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value,
      z.number(ageError).int(ageError).min(0, ageError)),
    enrollmentDate: z.iso.date(t("Enter your enrollment date.", "请填写入学日期。")),
  }).refine(p => fullName(p).length <= 180, {
    path: ["lastName"], message: t("Use up to 180 characters for your full name.", "姓名总长度不能超过 180 个字符。"),
  }).refine(p => ageOn(p.birthDate, day) === p.age, {
    path: ["age"], message: t("Age must match your date of birth.", "年龄与出生日期不符，请检查。"),
  }).refine(p => p.enrollmentDate >= p.birthDate, {
    path: ["enrollmentDate"], message: t("Enrollment cannot be before birth.", "入学日期不能早于出生日期。"),
  });
}

// Age is checked at registration and recalculated from the birthday afterwards.
export type RegistrationDetails = Omit<z.infer<ReturnType<typeof registrationSchema>>, "age">;
