import type { GoalMetric } from "./model";

export function GoalProgress({ metrics }: { metrics: GoalMetric[] }) {
  if (!metrics.length) return null;
  return (
    <div className="goal-metrics" role="group" aria-label="各项进度">
      {metrics.map(({ label, count, total }) => {
        const percent = Math.round((100 * count) / total);
        return (
          <div className="goal-metric" key={label}>
            <div>
              <span>{label}</span>
              <span>{count}/{total}</span>
              <strong>{percent}%</strong>
            </div>
            <progress value={count} max={total} aria-label={label} aria-valuetext={count + "/" + total} />
          </div>
        );
      })}
    </div>
  );
}
