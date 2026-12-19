"use client";

import { useState } from "react";
import { today } from "@/lib/dates";
import type { Profile } from "@/lib/model";
import { ageOn, defaultTimezone } from "@/lib/registration";
import { Field } from "./ui";

type Personal = Pick<Profile, "firstName" | "lastName" | "birthDate">;

export function PersonalFields({ locale, value, change, registration = false, timezone = defaultTimezone }: {
  locale: Profile["locale"];
  value: Personal;
  change: (patch: Partial<Personal>) => void;
  registration?: boolean;
  timezone?: string;
}) {
  const [enteredAge, setEnteredAge] = useState<string>();
  const chinese = locale === "zh";
  const day = today(timezone);
  const first = <Field key="firstName" label={chinese ? "名" : "First name"}>
    <input name="firstName" autoComplete="given-name" required={registration} maxLength={180}
      value={value.firstName} onChange={e => change({ firstName: e.target.value })}/>
  </Field>;
  const last = <Field key="lastName" label={chinese ? "姓" : "Last name"}>
    <input name="lastName" autoComplete="family-name" required={registration} maxLength={180}
      value={value.lastName} onChange={e => change({ lastName: e.target.value })}/>
  </Field>;
  return <>
    <div className="form-grid">{chinese ? [last, first] : [first, last]}</div>
    <div className="form-grid birth-fields">
      <Field label={chinese ? "出生日期" : "Date of birth"}>
        <input name="birthDate" type="date" autoComplete="bday" required={registration} max={day}
          value={value.birthDate} onChange={e => change({ birthDate: e.target.value })}/>
      </Field>
      <Field label={chinese ? "年龄" : "Age"}>
        <input name="age" type="number" min={0} step={1} inputMode="numeric" required={registration}
          readOnly={!registration} value={enteredAge ?? ageOn(value.birthDate, day) ?? ""}
          onChange={e => setEnteredAge(e.target.value)}/>
      </Field>
    </div>
  </>;
}
