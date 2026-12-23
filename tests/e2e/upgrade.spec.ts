import {expect,test} from "@playwright/test";
import {enterAsGuest} from "./guest";

test("personalized dashboard, program shortlist, notes and Classroom", async({page})=>{
  await enterAsGuest(page);
  await page.goto("/dashboard");
  await page.getByText("Customize dashboard").click();
  await page.getByRole("checkbox",{name:"Study coach"}).uncheck();
  await page.reload();
  await expect(page.getByText("Study coach · Today")).toHaveCount(0);
  await page.goto("/applications");
  await page.getByRole("button",{name:/Waterloo · Computer Engineering/}).click();
  await page.getByRole("combobox",{name:"Progress",exact:true}).selectOption("2");
  await page.reload();
  await expect(page.getByRole("combobox",{name:"Progress",exact:true})).toHaveValue("2");
  await page.goto("/classroom");
  await expect(page.getByRole("button",{name:"Connect Classroom"})).toBeVisible();
  await page.goto("/notes");
  await page.getByRole("button",{name:"New note"}).click();
  await page.getByRole("button",{name:"/ Blocks"}).click();
  await page.getByRole("button",{name:"Lecture template"}).click();
  await expect(page.getByText("Key concepts",{exact:true})).toBeVisible();
});
