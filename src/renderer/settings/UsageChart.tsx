import type { UsageDay } from "./usageDays";
import "./usageChart.css";

function dayLabel(start: number): string {
  return new Date(start).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Conversations started per day: one bar a day, the busiest labeled, exact counts on hover. */
export function UsageChart({ days }: { days: UsageDay[] | null }) {
  const total = days?.reduce((sum, d) => sum + d.count, 0);
  const peak = Math.max(0, ...(days ?? []).map((d) => d.count));
  const peakIndex = days?.findIndex((d) => d.count === peak);

  return (
    <div className="usage-chart">
      <div className="usage-chart__head">
        <span className="usage-chart__total">{total == null ? "…" : total.toLocaleString()}</span>
        <span className="usage-chart__caption">{total === 1 ? "conversation" : "conversations"} in the last 30 days</span>
      </div>
      <ol className="usage-chart__plot" aria-label="Conversations per day">
        {days?.map((day, i) => (
          <li key={day.start} className="usage-chart__day">
            {day.count > 0 ? (
              <span className="usage-chart__bar" style={{ height: `${(day.count / peak) * 100}%` }}>
                {i === peakIndex ? (
                  <span className="usage-chart__peak" aria-hidden>
                    {day.count.toLocaleString()}
                  </span>
                ) : null}
              </span>
            ) : null}
            <span className="usage-chart__tip">
              <strong>{day.count.toLocaleString()}</strong> {dayLabel(day.start)}
            </span>
          </li>
        ))}
      </ol>
      <div className="usage-chart__axis" aria-hidden>
        <span>{days?.[0] ? dayLabel(days[0].start) : "\u00a0"}</span>
        <span>Today</span>
      </div>
    </div>
  );
}
