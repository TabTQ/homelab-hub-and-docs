import { describe, expect, it } from "vitest";
import { widgetSummary } from "./WidgetLine";

describe("widgetSummary (v2 widgets)", () => {
  it("joins Prometheus values with their units and leaves a dash bare", () => {
    expect(
      widgetSummary("prometheus", {
        values: [
          { label: "CPU", text: "12.3", unit: "%" },
          { label: "Temp", text: "48", unit: "°C" },
          { label: "Disk", text: "1.2", unit: "TB" },
          { label: "Gone", text: "–", unit: "%" },
        ],
      }),
    ).toBe("CPU 12.3% · Temp 48°C · Disk 1.2 TB · Gone –");
  });
  it("leads air quality with India's AQI and its category", () => {
    expect(widgetSummary("airquality", { aqi: 346, category: "Very poor", pm25: 180.4, pm10: 260, usAqi: 231 })).toBe(
      "AQI 346 very poor · PM2.5 180.4 · PM10 260 · US AQI 231",
    );
  });
});
