import React, { act } from "react";
import { renderToStaticMarkup as markup } from "react-dom/server";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ChartContainer, ChartTooltipContent, ChartLegendContent } from "../components/ui/chart";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "../components/ui/carousel";
import { SidebarTrigger } from "../components/ui/sidebar";

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }) => children,
  Tooltip: () => null,
  Legend: () => null,
}));
const embla = vi.hoisted(() => vi.fn());
vi.mock("embla-carousel-react", () => ({ default: embla }));

it.each([
  [<SidebarTrigger key="sidebar" />, "SidebarProvider"],
  [<CarouselNext key="carousel" />, "<Carousel />"],
  [<ChartLegendContent key="legend" />, "<ChartContainer />"],
])("requires context for %o", (control, context) => {
  expect(() => markup(control)).toThrow(context);
});

const config = {
  revenue: { label: "Receitas", theme: { light: "green", dark: "lime" } },
  cost: { label: "Custo", color: "red", icon: () => <i>R$</i> },
};
const items = [
  { name: "values", dataKey: "revenue", payload: { kind: "revenue", fill: "green" }, value: 42 },
  { name: "cost", dataKey: "cost", value: 20, kind: "cost", payload: {} },
];
it("scopes theme overrides and resolves nested categories, icons and tooltip values", () => {
  const html = markup(
    <ChartContainer config={config} id="balance">
      <div>
        <ChartLegendContent nameKey="kind" payload={items} verticalAlign="top" />
        <ChartTooltipContent active label="revenue" nameKey="kind" payload={items} />
      </div>
    </ChartContainer>
  );
  for (const expected of [
    ".dark [data-chart=chart-balance]",
    "--color-revenue: green",
    "--color-revenue: lime",
    "--color-cost: red",
    "Receitas",
    "Custo",
    "<i>R$</i>",
    "42",
    "20",
  ])
    expect(html).toContain(expected);
});
it("supports formatted tooltip rows, absent labels and an empty series", () => {
  const html = markup(
    <ChartContainer config={{}}>
      <div>
        <ChartLegendContent />
        <ChartTooltipContent active hideLabel />
        <ChartTooltipContent active indicator="line" payload={items.slice(0, 1)} />
        <ChartTooltipContent
          active
          label="Total"
          labelFormatter={(v) => v + " por grupo"}
          formatter={(v, k) => k + "=" + v}
          payload={items}
        />
      </div>
    </ChartContainer>
  );
  expect(html).not.toContain("<style>");
  expect(html).toContain("Total por grupo");
  expect(html).toContain("cost=20");
  expect(html).toContain("values=42");
});
it("tracks carousel limits, keyboard movement and detaches the selection handler", async () => {
  const api = {
    canScrollNext: () => true,
    canScrollPrev: () => false,
    on: vi.fn(),
    off: vi.fn(),
    scrollNext: vi.fn(),
    scrollPrev: vi.fn(),
  };
  const setApi = vi.fn();
  const container = document.createElement("div");
  const root = createRoot(container);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    embla.mockReturnValue([null, undefined]);
    const draw = () =>
      act(async () =>
        root.render(
          <Carousel orientation="vertical" setApi={setApi}>
            <CarouselContent>
              <CarouselItem>Item A</CarouselItem>
            </CarouselContent>
            <CarouselPrevious />
            <CarouselNext />
          </Carousel>
        )
      );
    await draw();
    expect(container.querySelectorAll("button:disabled")).toHaveLength(2);
    embla.mockReturnValue([null, api]);
    await draw();
    expect(setApi).toHaveBeenCalledWith(api);
    expect(embla).toHaveBeenLastCalledWith({ axis: "y" }, undefined);
    const [previous, next] = container.querySelectorAll("button");
    expect(previous.disabled).toBe(true);
    next.click();
    const select = api.on.mock.calls.find(([name]) => name === "select")[1];
    await act(async () => {
      select();
      select({ ...api, canScrollPrev: () => true, canScrollNext: () => false });
    });
    expect(next.disabled).toBe(true);
    previous.click();
    for (const key of ["ArrowLeft", "ArrowRight", "Tab"]) {
      const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
      previous.dispatchEvent(e);
      expect(e.defaultPrevented).toBe(key !== "Tab");
    }
    expect(api.scrollNext).toHaveBeenCalledTimes(2);
    expect(api.scrollPrev).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(api.off).toHaveBeenCalledWith("select", expect.any(Function));
});
it("renders an empty legend marker instead of a label for a malformed primitive entry", () => {
  const html = markup(
    <ChartContainer config={config}>
      <ChartLegendContent payload={["unrecognized"]} />
    </ChartContainer>
  );
  expect(html).not.toContain("Receitas");
  expect(html).not.toContain("Custo");
  expect(html).toContain("rounded-[2px]");
});
