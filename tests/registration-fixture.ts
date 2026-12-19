import { today } from "../src/lib/dates";
import { defaultTimezone } from "../src/lib/registration";

export function registration(firstName: string, lastName: string) {
  const age = Number(today(defaultTimezone).slice(0, 4)) - 2009;
  return { firstName, lastName, birthDate: "2009-01-01", age, enrollmentDate: "2025-09-02" };
}
