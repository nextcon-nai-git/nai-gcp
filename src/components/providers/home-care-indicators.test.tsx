import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ui } from "../../../tests/ui/harness";
import { HomeCareIndicators } from "./home-care-indicators";

let view: ReturnType<typeof ui>;
const rates = () =>
  Array.from(view.container.querySelectorAll("output"), (output) => output.textContent);
const enter = (key: string, value: string) => view.input(`input[name="${key}"]`, value);

beforeEach(async () => {
  view = ui();
  await view.render(<HomeCareIndicators />);
});
afterEach(async () => view.cleanup());

describe("Indicadores de atenção domiciliar", () => {
  it("usa a base do dia 15 de cada modalidade, distingue zero de lacunas e limpa a prévia", async () => {
    expect(rates()).toEqual(Array(5).fill("Pendente"));
    for (const [key, value] of Object.entries({
      total: "30",
      assistance: "20",
      admission: "10",
      deaths: "0",
      hospital: "1",
      infection: "2",
      discharged: "3",
      released: "4",
    }))
      await enter(key, value);
    expect(rates()).toEqual(["0,00%", "3,33%", "20,00%", "15,00%", "40,00%"]);
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    await view.click("Limpar prévia");
    expect(rates()).toEqual(Array(5).fill("Pendente"));
    expect(Array.from(view.container.querySelectorAll("input")).every((el) => !el.value)).toBe(
      true
    );
  });

  it("sinaliza censos inconsistentes, preserva taxas acima de 100% e não divide por zero", async () => {
    await enter("assistance", "10");
    await enter("admission", "0");
    await enter("total", "11");
    expect(view.container.textContent).toContain("Confira o censo");
    await enter("total", "9");
    expect(view.container.textContent).toContain("Confira o censo");
    await enter("total", "10");
    await enter("deaths", "1");
    await enter("hospital", "12");
    expect(rates()).toEqual(["Sem base", "120,00%", "Sem base", "Pendente", "Sem base"]);
    expect(view.container.querySelectorAll('[role="alert"]')).toHaveLength(2);
  });

  it("marca entradas inválidas e permite corrigi-las sem afetar os demais indicadores", async () => {
    await enter("total", "2");
    await enter("hospital", "1");
    for (const invalid of ["-1", "2.5", "2,5", "1e3", "9007199254740992"]) {
      await enter("admission", invalid);
      expect(rates()).toEqual(["Revisar", "50,00%", "Revisar", "Pendente", "Revisar"]);
      expect(view.container.querySelector('[aria-invalid="true"]')).not.toBeNull();
    }
    await enter("admission", "4");
    await enter("deaths", "x");
    expect(rates()[0]).toBe("Revisar");
    await enter("deaths", "1");
    expect(rates()[0]).toBe("25,00%");
    expect(view.container.querySelector('[aria-invalid="true"]')).toBeNull();
  });
});
