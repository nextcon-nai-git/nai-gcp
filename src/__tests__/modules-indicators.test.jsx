import { cloneElement } from "react";
import { expect, it, vi } from "vitest";
import { find, all, by, text, click, render } from "./modules-dom";
import { RiskHeatmap } from "../components/dashboard/risk-heatmap";
import { Sparkline } from "../components/dashboard/sparkline";
import { SstOverviewCharts } from "../components/dashboard/sst-overview-charts";
import { ExamHistoryChart } from "../components/medical/exam-history-chart";
import { PredictiveHealthDashboard } from "../components/analytics/predictive-health-dashboard";
import { NaiSalesPitch } from "../components/commercial/nai-sales-pitch";
import { GoogleCalendarSyncWidget } from "../components/GoogleCalendarSyncWidget";
import { NotificationCenter } from "../components/notifications/notification-center";

vi.mock("recharts", () => {
  const Container = ({ children }) => <div>{children}</div>;
  const Empty = () => null;
  return {
    ResponsiveContainer: Container,
    AreaChart: ({ children }) => <svg>{children}</svg>,
    BarChart: Container,
    Area: Empty,
    Bar: Empty,
    Cell: Empty,
    XAxis: Empty,
    CartesianGrid: Empty,
    ReferenceLine: Empty,
    ReferenceArea: Empty,
    Line: Empty,
    Tooltip: ({ content }) =>
      content ? (
        <foreignObject>
          {cloneElement(content, { active: true, payload: [{ value: 123.5 }] })}
        </foreignObject>
      ) : null,
    LineChart: ({ data, children }) => (
      <div>
        <span>{data.map((row) => row.fullDate).join(",")}</span>
        {children}
      </div>
    ),
    YAxis: ({ domain }) =>
      typeof domain?.[0] === "function" ? (
        <span>
          {domain[0](10)}–{domain[1](20)}
        </span>
      ) : null,
  };
});
it("ordena o histórico de exames e inclui valores fora da faixa no eixo", async () => {
  const data = [
    { date: "2026-04-30", value: 20 },
    { date: "2026-01-02", value: 10 },
  ];
  await render(<ExamHistoryChart examCode="HEM" data={data} />);
  expect(text()).toContain("Hemoglobina");
  expect(text()).toContain("2026-01-02,2026-04-30");
  expect(text()).toContain("8–24");
  expect(data[0].date).toBe("2026-04-30");
});
it("mantém os indicadores monetários separados de contagens e IDs duplicados", async () => {
  await render(
    <>
      <Sparkline data={[{ value: 123.5 }]} isCurrency />
      <Sparkline data={[{ value: 123.5 }]} />
    </>
  );
  expect(all("foreignObject").map((el) => text(el))).toEqual(["R$ 123,50", "123"]);
  expect(new Set(all("linearGradient").map((el) => el.id)).size).toBe(2);
});
it("renderiza projeção, panorama e os 25 produtos na ordem da matriz de riscos", async () => {
  await render(
    <>
      <PredictiveHealthDashboard />
      <SstOverviewCharts />
      <section>
        <RiskHeatmap />
      </section>
    </>
  );
  expect(text()).toContain("Projeção Próximo Trimestre");
  expect(text()).toContain("Evolução de Acidentes");
  const cells = all("section div").filter((d) => !d.childElementCount && /^\d+$/.test(text(d)));
  expect(cells.map((d) => Number(text(d)))).toEqual(
    [5, 4, 3, 2, 1].flatMap((p) => [1, 2, 3, 4, 5].map((s) => s * p))
  );
});
it("permite expandir e recolher a descrição de um único serviço", async () => {
  await render(<NaiSalesPitch />);
  const title = by(/Elaboração de Documentos/, "h5");
  await click(title);
  const details = by(/Emitimos e mantemos/, "p");
  expect(details.closest(".grid").classList.contains("opacity-100")).toBe(true);
  await click(title);
  expect(details.closest(".grid").classList.contains("opacity-0")).toBe(true);
});
it("direciona ao agendador e deixa explícita a indisponibilidade dos alertas", async () => {
  await render(
    <>
      <GoogleCalendarSyncWidget />
      <NotificationCenter />
    </>
  );
  expect(by(/Abrir agendador/, "a").getAttribute("href")).toBe("/aso-scheduler");
  await click(find('[aria-label="Abrir central de alertas"]'));
  expect(text()).toContain("Consulta indisponível");
});
