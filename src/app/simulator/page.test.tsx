import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ui } from "../../../tests/ui/harness";

vi.mock("@/components/ui/slider", () => ({
  Slider: ({
    value,
    onValueChange,
    min = 0,
    max,
    step,
  }: {
    value: number[];
    onValueChange: (value: number[]) => void;
    min?: number;
    max: number;
    step: number;
  }) => (
    <input
      type="range"
      value={value[0]}
      min={min}
      max={max}
      step={step}
      onChange={(event) => onValueChange([Number(event.target.value)])}
    />
  ),
}));
import Page from "./page";

let v: ReturnType<typeof ui>;
beforeEach(() => {
  v = ui();
  vi.spyOn(window, "print").mockImplementation(() => {});
});
afterEach(async () => {
  await v.cleanup();
  vi.restoreAllMocks();
});
describe("FAP scenario report", () => {
  it.each(["Relatório FAP", "Gerar Dossiê Financeiro"])(
    "opens the displayed scenario for printing from %s",
    async (label) => {
      await v.render(<Page />);
      await v.input('input[type="range"]', "100000000");
      await v.click(label);
      expect(window.print).toHaveBeenCalledOnce();
      expect(v.container.textContent).toContain("R$ 100.0M");
    }
  );
  it("renders a finite comparison when the scenario payroll is zero", async () => {
    await v.render(<Page />);
    await v.input('input[type="range"]', "0");
    expect((v.container.querySelector(".h-full.bg-emerald-500") as HTMLElement).style.width).toBe(
      "0%"
    );
  });
});
