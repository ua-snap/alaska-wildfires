import { test, expect } from "@playwright/test";

const url = "http://localhost:8080";
const empty = { type: "FeatureCollection", features: [] };
const fires = {
  ...empty,
  features: [
    {
      type: "Feature",
      geometry: { type: "Point", coordinates: [-152.5, 65] },
      properties: { NAME: "Test point", active: "1", acres: 12 },
    },
  ],
};
const tile = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64"
);

async function mockLayers(page, replies) {
  await page.route("**/*", (route) => {
    const { pathname, searchParams, origin } = new URL(route.request().url());
    if (pathname.endsWith("/wfs")) {
      const name = searchParams.get("typeName").split(":").pop();
      return route.fulfill(replies[name] || { json: empty });
    }
    if (pathname.endsWith("/wms")) {
      const layer = searchParams.get("layers").split(":").pop();
      return route.fulfill(
        replies[layer] || { contentType: "image/png", body: tile }
      );
    }
    if (pathname.endsWith("/places/communities")) {
      return route.fulfill({ json: [] });
    }
    if (pathname.endsWith("/status.json")) {
      const updated = "2025070100";
      return route.fulfill({
        json: { updated, layers: { aqi_forecast: { updated } } },
      });
    }
    return origin === url ? route.continue() : route.abort();
  });
}

test("retry a failed fire pair without publishing partial totals", async ({ page }) => {
  const replies = {
    fire_points: { json: fires },
    fire_polygons: { status: 503 },
  };
  await mockLayers(page, replies);
  await page.goto(url);
  const status = page.locator('#mv-ak-fires [role="status"]');
  await expect(status).toContainText("Wildfires");
  await expect(page.locator(".intro .glow")).toHaveCount(0);
  await expect(page.locator(".leaflet-marker-icon.active")).toHaveCount(0);

  replies.fire_polygons = { json: empty };
  await status.getByRole("button", { name: /Retry .*Wildfires/ }).click();
  await expect(status).toHaveCount(0);
  await expect(page.locator(".intro .glow")).toContainText("12 acres");
  await expect(page.locator(".leaflet-marker-icon.active")).toHaveCount(1);
});

test("a service exception differs from a valid empty layer", async ({ page }) => {
  const replies = {
    fire_points: { json: fires },
    purple_air_dec: { contentType: "text/xml", body: "<ServiceException/>" },
  };
  await mockLayers(page, replies);
  await page.goto(url + "/?layers=0,1,4");
  const status = page.locator('#mv-ak-fires [role="status"]');
  await expect(status.locator("li")).toHaveCount(1);
  await expect(status).toContainText("Current air quality");
  await expect(page.locator(".intro .glow")).toContainText("12 acres");
  await page.locator('#purple_air [role="button"]').click();
  await expect(status).toHaveCount(0);
  await page.locator('#purple_air [role="button"]').click();
  replies.purple_air_dec = { json: empty };
  await status.getByRole("button").press("Enter");
  await expect(status).toHaveCount(0);
});

test("tile errors produce one warning for the affected overlay", async ({ page }) => {
  const replies = { spruceadj_3338: { status: 503 } };
  await mockLayers(page, replies);
  await page.goto(url + "/?layers=3");
  const status = page.locator('#mv-ak-fires [role="status"]');
  await expect(status.locator("li")).toHaveCount(1);
  await expect(status).toContainText("Fire Danger Ratings");
  delete replies.spruceadj_3338;
  await status.getByRole("button").click();
  const reloaded = page.locator('img[src*="spruceadj_3338"].leaflet-tile-loaded');
  await expect(reloaded.first()).toBeVisible();
  await expect(status).toHaveCount(0);
});
