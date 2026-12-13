"use client";

import type { Series } from "@hashinet/types";
import { useEffect, useRef, useState } from "react";
import { count } from "@/lib/data-size";

/**
 * Gridlines from a step of 1, 2 or 5 times a power of ten, so a chart keeps about six at any size
 * (prototype `niceMax`).
 */
function niceMax(peak: number): { max: number; ticks: number[] } {
  const power = 10 ** Math.floor(Math.log10(Math.max(peak, 1) / 6));
  const step =
    peak <= 5
      ? 2
      : peak <= 15
        ? 5
        : peak <= 40
          ? 10
          : peak <= 120
            ? 20
            : ([1, 2, 5, 10].map((m) => m * power).find((x) => peak / x <= 7) ?? 10 * power);
  const max = (Math.floor(peak / step) + 1) * step;
  const ticks: number[] = [];
  for (let t = 0; t <= max; t += step) ticks.push(t);
  return { max, ticks };
}

/** "12k", "1.5M": an axis's money or count, short. */
function shortNumber(v: number): string {
  if (v === 0) return "0";
  if (v >= 1_000_000) return `${+(v / 1_000_000).toFixed(1)}M`;
  if (v >= 1000) return `${+(v / 1000).toFixed(1)}k`;
  return String(v);
}

/**
 * The chart's own width in pixels, so it draws at the size it is shown: its text stays the size the
 * stylesheet sets on a phone and on a wide screen alike. Null until it is measured.
 */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width];
}

/**
 * The line in runs: solid between whole buckets, dashed into one its figure covers only part of
 * (a week the period cuts short, today), so a part is read as "so far", not as a fall.
 */
function runs(
  shown: number[],
  axis: { complete: boolean }[],
): { from: number; to: number; part: boolean }[] {
  const out: { from: number; to: number; part: boolean }[] = [];
  for (let i = 0; i + 1 < shown.length; i += 1) {
    const part = !axis[i]?.complete || !axis[i + 1]?.complete;
    const prev = out[out.length - 1];
    if (prev && prev.part === part && prev.to === i) prev.to = i + 1;
    else out.push({ from: i, to: i + 1, part });
  }
  return out;
}

/**
 * The one line chart (prototype `lineChart`): Analytics' Sales and Usage and a venue's page. The
 * axis runs the whole period; the line stops at the last value, marked with a dot, as a series
 * holds null after today. The house chart (as Soko's): the value axis on the right,
 * horizontal gridlines only, and a readout above that names the series with its latest value at
 * rest and the value under the pointer (or a tap) as it moves, with a dashed crosshair.
 */
/** "a month", "an hour". */
const an = (unit: string) => `${/^h/.test(unit) ? "an" : "a"} ${unit}`;

export function LineChart({
  values,
  axis,
  label,
  name,
  format = count,
  compare = null,
  unit,
  height = 260,
}: {
  values: Series;
  /**
   * Each bucket's key, its label on the axis, whether it has started, whether its figure covers all
   * of it, and whether it is still going.
   */
  axis: { key: string; label: string; past: boolean; complete: boolean; running: boolean }[];
  /** What it shows, for screen readers: "Takings per day, TSh 412,000". */
  label: string;
  /** The series' name in the readout: "Takings", "Sessions". */
  name: string;
  /** A value as the readout writes it in full ("TSh 44,400"); the axis keeps its short form. */
  format?: (v: number) => string;
  /** A line to compare with, dashed and quieter, named in the readout first: last week's. */
  compare?: { name: string; values: number[] } | null;
  /** What a bucket is, for the legend under a line that runs into a part of one: "week". */
  unit: string;
  height?: number;
}) {
  const [box, measured] = useWidth();
  const [at, setAt] = useState<number | null>(null);
  const w = measured ?? 1100;
  const [top, left, bottom, right] = [12, 10, 28, 52];
  const ih = height - top - bottom;
  const iw = w - left - right;
  const shown = values.filter((v): v is number => v !== null);
  const { max, ticks } = niceMax(Math.max(...shown, ...(compare?.values ?? []), 4));
  const x = (i: number) => left + (iw * i) / Math.max(axis.length - 1, 1);
  const y = (v: number) => top + ih - (ih * v) / max;
  const last = shown.length - 1;
  // The pointer reads every point drawn: today's line, or a compared line that runs further (before
  // today's first hour, only last week's has points).
  const reach = Math.max(last, (compare?.values.length ?? 0) - 1);
  // As many labels as fit, about one per 72px, so neighbours never run together on a phone.
  const step = Math.max(1, Math.ceil(axis.length / Math.max(2, Math.floor(iw / 72))));
  const lines = runs(shown, axis);
  // The point under the pointer, in the drawing's own units, never past the last value.
  const point = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - r.left) * w) / r.width;
    setAt(Math.max(0, Math.min(reach, Math.round(((px - left) / iw) * (axis.length - 1)))));
  };
  const i = at ?? (last >= 0 ? last : reach);
  const value = shown[i] ?? null;
  const hovered = at === null ? null : (shown[at] ?? null);
  const before = at === null ? null : (compare?.values[at] ?? null);
  return (
    <div ref={box} className="chartframe">
      {i >= 0 ? (
        <div className="readout">
          <span className="when">{axis[i]?.label}</span>
          {compare ? (
            <span className="ki">
              <i className="ghost" />
              {compare.name} <b className="num">{format(compare.values[i] ?? 0)}</b>
            </span>
          ) : null}
          <span className="ki">
            <i />
            {name} <b className="num">{value === null ? "—" : format(value)}</b>
          </span>
        </div>
      ) : null}
      <svg
        className="chart"
        viewBox={`0 0 ${w} ${height}`}
        role="img"
        aria-label={label}
        onPointerMove={point}
        onPointerDown={point}
        onPointerLeave={() => setAt(null)}
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={w - right} y1={y(t)} y2={y(t)} className="grid" />
            <text x={w - right + 10} y={y(t) + 4.5} className="axis" textAnchor="start">
              {shortNumber(t)}
            </text>
          </g>
        ))}
        {compare ? (
          <polyline
            className="ghost"
            points={compare.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ")}
          />
        ) : null}
        {lines.map((run) => (
          <polyline
            key={`${run.from}-${run.part}`}
            className={run.part ? "line part" : "line"}
            points={shown
              .slice(run.from, run.to + 1)
              .map((v, i) => `${x(run.from + i).toFixed(1)},${y(v).toFixed(1)}`)
              .join(" ")}
          />
        ))}
        {last >= 0 ? (
          <circle cx={x(last)} cy={y(shown[last] ?? 0)} r={4.5} className="dot" />
        ) : null}
        {at !== null ? (
          <>
            <line className="cross" x1={x(at)} x2={x(at)} y1={top} y2={top + ih} />
            {before !== null ? (
              <circle className="hover ghost" cx={x(at)} cy={y(before)} r={4} />
            ) : null}
            {hovered !== null ? (
              <circle className="hover" cx={x(at)} cy={y(hovered)} r={4} />
            ) : null}
          </>
        ) : null}
        {axis.map((a, i) =>
          i % step === 0 ? (
            <text
              key={a.key}
              x={x(i)}
              y={height - 6}
              className="axis"
              textAnchor={i === 0 ? "start" : i === axis.length - 1 ? "end" : "middle"}
            >
              {a.label}
            </text>
          ) : null,
        )}
      </svg>
      {lines.some((run) => run.part) ? (
        <p className="legend">
          <span className="lg part" aria-hidden="true" />
          {/* Cut short: started, not whole, and not the one still going; later buckets have no figure. */}
          {axis.some((a) => a.running)
            ? axis.some((a) => a.past && !a.complete && !a.running)
              ? `Part of ${an(unit)}, or so far`
              : `So far: part of ${an(unit)}`
            : `Part of ${an(unit)}: the period cuts it short`}
        </p>
      ) : null}
    </div>
  );
}
