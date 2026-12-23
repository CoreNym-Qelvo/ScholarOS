import {test,expect} from "@playwright/test";
import {enterAsGuest} from "./guest";

test("workspace personalization, quick tutor, focus and phone shortcuts",async({page},info)=>{
  await enterAsGuest(page);
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("Customize workspace").click();
  await button("Lagoon").click();
  await page.locator(".appearance input[type=file]").setInputFiles({
    name:"sample.png",mimeType:"image/png",buffer:await page.screenshot({clip:{x:0,y:0,width:20,height:20}})
  });
  await expect(page.locator(".wallpaper")).toHaveCount(1);
  await button("Remove image").click();
  await page.getByText("Sidebar · show and pin").click();
  await button("Pin Notes").click();
  await page.getByRole("checkbox",{name:"ESL Center"}).uncheck();
  await page.getByText("Mobile navigation").click();
  await page.getByRole("combobox",{name:"Shortcut 2"}).selectOption("notes");
  await page.keyboard.press("Escape");
  await button("Toggle sidebar").click();
  await page.reload();
  await expect(page.locator(".frame")).toHaveClass(/mini/);
  await expect(page.locator("html")).toHaveAttribute("data-palette","lake");
  await expect(page.locator(".sidebar nav a").first()).toHaveAttribute("href","/notes");
  await expect(page.locator(".nav-esl")).toHaveCount(0);
  await button("Toggle sidebar").click();
  await button("Quick tutor").click();
  await expect(page.getByRole("dialog",{name:"Quick tutor"})).toBeVisible();
  await button("Minimize").click();
  await page.screenshot({path:info.outputPath("desktop.png")});
  await page.goto("/study");
  await page.getByLabel("Study notes").fill("Finish practice");
  await button("Focus mode").click();
  await expect(page.locator(".sidebar")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Study notes")).toHaveValue("Finish practice");
  await page.setViewportSize({width:360,height:800});
  const dock=page.locator(".mobile-dock");
  await dock.getByText("Notes").click();
  await expect(page).toHaveURL(/\/notes$/);
  await dock.getByText("Home").click();
  await expect(page.getByText("Customize dashboard")).toBeVisible();
  await button("Quick tutor").click();
  await expect(page.getByRole("dialog",{name:"Quick tutor"})).toBeVisible();
  await button("Minimize").click();
  await page.screenshot({path:info.outputPath("phone.png")});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBe(360);
});
