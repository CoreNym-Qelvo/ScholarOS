import { expect, type Page } from "@playwright/test";

export async function enterAsGuest(page: Page) {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/login$/);
  await page.getByRole("button", { name: "Continue as guest" }).click();
  await expect(page.locator(".frame[aria-busy=false]")).toBeVisible();
  await expect(page.locator("main h1")).toBeVisible();
}
