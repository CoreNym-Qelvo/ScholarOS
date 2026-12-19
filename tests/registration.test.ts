import assert from "node:assert/strict";
import test from "node:test";
import { profileSchema } from "../src/lib/model";
import { ageOn, fullName, registrationSchema } from "../src/lib/registration";

test("age changes on the birthday, using calendar dates", () => {
  assert.equal(ageOn("2008-09-01", "2026-08-31"), 17);
  assert.equal(ageOn("2008-09-01", "2026-09-01"), 18);
  assert.equal(ageOn("2008-02-29", "2026-02-28"), 17);
  assert.equal(ageOn("2008-02-29", "2026-03-01"), 18);
  assert.equal(ageOn("", "2026-03-01"), undefined);
  assert.equal(ageOn("2026-04-01", "2026-03-01"), undefined);
});

test("registration requires separate names, valid dates and matching whole years", () => {
  const schema = registrationSchema("zh", "2026-08-31");
  const valid = { firstName: " 明 ", lastName: "欧阳", birthDate: "2008-09-01", age: "17", enrollmentDate: "2026-09-01" };
  const parsed = schema.parse(valid);
  assert.equal(parsed.age, 17);
  assert.equal(fullName(parsed), "欧阳明");
  assert.equal(fullName({ firstName: "Jean Paul", lastName: "Li" }), "Jean Paul Li");
  for (const field of Object.keys(valid)) {
    assert.equal(schema.safeParse({ ...valid, [field]: "" }).success, false, field);
    assert.equal(schema.safeParse({ ...valid, [field]: undefined }).success, false, field);
  }
  for (const patch of [
    { firstName: "  " }, { lastName: " " }, { firstName: "a".repeat(180) },
    { birthDate: "2009-02-29" }, { birthDate: "2026-09-02" },
    { age: 18 }, { age: 17.1 }, { age: null }, { age: -1 },
    { enrollmentDate: "2008-08-31" }, { enrollmentDate: "2025-11-31" },
  ]) assert.equal(schema.safeParse({ ...valid, ...patch }).success, false, JSON.stringify(patch));
});

test("legacy profiles remain usable without guessing split names, and edits preserve date order", () => {
  const legacy = profileSchema.parse({ name: "Student" });
  assert.deepEqual([legacy.firstName, legacy.lastName, legacy.birthDate], ["", "", ""]);
  assert.equal(profileSchema.safeParse({ ...legacy, birthDate: "2999-01-01" }).success, false);
  assert.equal(profileSchema.safeParse({ ...legacy, birthDate: "2009-01-01", enrollmentDate: "2008-01-01" }).success, false);
});
