import {
  CATEGORY_NAME,
  type CostGroup,
  type FinancialView,
  type ProfitFigures,
} from "@hashinet/types";
import { a4, INK, LINE, MUTED, mark } from "../../core/pdf/document.js";
import { longDay } from "../../core/time/business-day.js";
import { tsh } from "../../platform/billing/invoice-emails.js";
import { monthWords } from "../months/closed.js";

/** An amount in a statement: a dash for nothing, a minus before the currency. */
const amt = (n: number) => (n === 0 ? "–" : n < 0 ? `−${tsh(-n)}` : tsh(n));

/** A row: a figure, a line under a group (indented), a group's heading, a subtotal, or the total. */
type Row = { label: string; values: number[]; kind: "plain" | "line" | "head" | "total" | "sub" };
const ROW = 17;

/**
 * A business's statements for a month, for the bank (Reports › Financial, Export for the bank): profit
 * and loss against the month before, the cash flow, and what it owns and owes today. Accounts for
 * running the business, not tax accounts; the figures are the Financial report's.
 */
export function statementsPdf(
  view: FinancialView,
  business: { name: string; area: string; region: string },
  today: string,
): Promise<Buffer> {
  const cashFlow = view.cashFlow;
  const owns = view.owns;
  if (cashFlow === null || owns === null) {
    throw new Error("The statements are the whole business's");
  }
  const month = monthWords(view.month);
  const { doc, done } = a4({ Title: `${business.name}, ${month}`, Author: business.name });
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const width = right - left;
  const rule = (y: number, color = LINE, w = 0.75) =>
    doc.moveTo(left, y).lineTo(right, y).lineWidth(w).strokeColor(color).stroke();

  // Whose statements, for which month, and what they are.
  mark(doc, left, 48);
  doc
    .font("bold")
    .fontSize(14)
    .fillColor(INK)
    .text(business.name, left + 30, 52);
  doc
    .font("regular")
    .fontSize(8.5)
    .fillColor(MUTED)
    .text(`${business.area}, ${business.region}`, left, 78);
  doc.font("bold").fontSize(20).fillColor(INK).text("Statements", left, 46, {
    width,
    align: "right",
  });
  doc
    .font("semibold")
    .fontSize(11)
    .text(view.month === view.current ? `${month}, to date` : month, left, 74, {
      width,
      align: "right",
    });
  let y = 104;
  rule(y);
  y += 10;
  doc
    .font("regular")
    .fontSize(9)
    .fillColor(MUTED)
    .text(
      `Accounts for running the business, not tax accounts, from its records in HashiNet on ${longDay(today)}. Each sale and cost counts in the month it is booked.`,
      left,
      y,
      { width },
    );
  y = doc.y + 8;

  /** A statement: its title, its column headings, and its rows. */
  const statement = (title: string, cols: string[], rows: Row[], note: string | null) => {
    // A statement stays on one page.
    const height = 14 + 20 + 13 + rows.length * ROW + (note ? 16 : 0);
    if (y + height > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      y = doc.page.margins.top - 14;
    }
    y += 14;
    doc.font("bold").fontSize(12).fillColor(INK).text(title, left, y);
    y = doc.y + 6;
    const colW = 110;
    const labelW = width - colW * cols.length;
    doc.font("regular").fontSize(8).fillColor(MUTED);
    cols.forEach((c, i) => {
      doc.text(c, left + labelW + colW * i, y, { width: colW, align: "right" });
    });
    y += 13;
    rule(y);
    for (const r of rows) {
      const top = y + 4;
      const weight = r.kind === "line" || r.kind === "plain" ? "regular" : "semibold";
      const indent = r.kind === "line" ? 12 : 0;
      doc
        .font(weight)
        .fontSize(9.5)
        .fillColor(r.kind === "head" ? MUTED : INK)
        .text(r.label, left + indent, top, { width: labelW - indent });
      r.values.forEach((v, i) => {
        doc.text(amt(v), left + labelW + colW * i, top, { width: colW, align: "right" });
      });
      y = top + ROW - 4;
      if (r.kind === "total" || r.kind === "sub") rule(y - 1, r.kind === "total" ? INK : LINE);
    }
    if (note) {
      doc
        .font("regular")
        .fontSize(8)
        .fillColor(MUTED)
        .text(note, left, y + 6, { width });
      y = doc.y;
    }
  };

  // Profit and loss, against the month before when the books have one.
  const p = view.figures;
  const q = view.before;
  const both = (f: (x: ProfitFigures) => number) => (q ? [f(p), f(q)] : [f(p)]);
  const group = (g: CostGroup): Row[] =>
    p.costs
      .filter((c) => c.group === g)
      .map((c) => ({
        label: CATEGORY_NAME[c.category],
        values: both((x) => -(x.costs.find((k) => k.category === c.category)?.amountTsh ?? 0)),
        kind: "line",
      }));
  const short = (m: string) => monthWords(m).slice(0, 3);
  statement(
    "Profit and loss",
    q ? [short(p.month), short(q.month)] : [short(p.month)],
    [
      { label: "Vouchers sold", values: both((x) => x.salesTsh), kind: "plain" },
      ...(p.refundsTsh || q?.refundsTsh
        ? [{ label: "Refunds", values: both((x) => -x.refundsTsh), kind: "plain" as const }]
        : []),
      { label: "Net sales", values: both((x) => x.netTsh), kind: "sub" },
      { label: "Direct costs", values: [], kind: "head" },
      ...group("direct"),
      { label: "Gross profit", values: both((x) => x.grossTsh), kind: "sub" },
      { label: "Overheads", values: [], kind: "head" },
      ...group("overheads"),
      ...(p.financeTsh || q?.financeTsh
        ? [
            {
              label: "Operating profit",
              values: both((x) => x.operatingTsh),
              kind: "sub" as const,
            },
            { label: "Finance", values: [], kind: "head" as const },
            ...group("finance"),
          ]
        : []),
      { label: "Net profit or loss", values: both((x) => x.profitTsh), kind: "total" },
    ],
    p.feeToDate ? "HashiNet's fees for the month in progress are its fee to date." : null,
  );

  // The cash flow: the month, and since the books began.
  const a = cashFlow.month;
  const b = cashFlow.sinceFigures;
  statement(
    "Cash flow",
    [short(view.month), `Since ${monthWords(cashFlow.since)}`],
    [
      { label: "Trading", values: [a.tradingTsh, b.tradingTsh], kind: "sub" },
      { label: "Sales in", values: [a.salesTsh, b.salesTsh], kind: "line" },
      { label: "Costs paid", values: [-a.costsTsh, -b.costsTsh], kind: "line" },
      {
        label: "Investment: routers and equipment",
        values: [-a.investedTsh, -b.investedTsh],
        kind: "sub",
      },
      { label: "Money added and taken out", values: [a.addedTsh, b.addedTsh], kind: "sub" },
      { label: "Change in cash", values: [a.changeTsh, b.changeTsh], kind: "total" },
    ],
    null,
  );

  // What the business owns and owes today.
  statement(
    `Owns and owes, ${longDay(today)}`,
    ["Amount"],
    [
      { label: "Cash in the business's accounts", values: [owns.inAccountsTsh], kind: "line" },
      { label: "Cash in people's hands", values: [owns.inHandsTsh], kind: "line" },
      {
        label: "Routers, setups and equipment, at cost",
        values: [owns.equipmentTsh],
        kind: "line",
      },
      { label: "Owns", values: [owns.ownsTsh], kind: "sub" },
      { label: "Bills not yet paid", values: [owns.billsTsh], kind: "line" },
      { label: "Loans", values: [owns.loansTsh], kind: "line" },
      { label: "Owes", values: [owns.owesTsh], kind: "sub" },
      { label: "What the business is worth (estimate)", values: [owns.worthTsh], kind: "total" },
    ],
    "Equipment at cost; no depreciation.",
  );

  doc.end();
  return done;
}
