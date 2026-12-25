import { test, expect } from "@playwright/test";

test.use({ javaScriptEnabled: false });

test("public OAuth pages and crawler files are accessible without a session or JavaScript", async ({ page, request }) => {
  for (const path of ["/", "/privacy?lang=en", "/terms?lang=en", "/robots.txt", "/sitemap.xml"]) {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBe(200);
    if (path === "/robots.txt") expect(await response.text()).toContain("Sitemap:");
    if (path === "/sitemap.xml") expect(await response.text()).toContain("/privacy?lang=en");
  }
  await page.goto("/");
  await expect(page).toHaveTitle("ScholarOS");
  await expect(page.locator("h1")).toHaveText("ScholarOS");
  await expect(page.locator("main")).toContainText("Google Classroom");
  await page.getByRole("link", {name: "Privacy Policy"}).click();
  await expect(page.locator("h1")).toHaveText("ScholarOS Privacy Policy");
  for (const topic of ["Google user data access and use", "Google data storage and protection",
    "Google data sharing and Limited Use", "Google data retention and deletion"]) {
    await expect(page.getByRole("heading", {name: topic})).toBeVisible();
  }
  await expect(page.locator("article")).toContainText("dannio.nex@hotmail.com");
});
