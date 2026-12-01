import { decisionLabel } from "@/lib/format";
import type { Decision } from "@/lib/types";

export function DecisionBadge({
  decision,
  size = "sm",
  source = "draft",
}: {
  decision: Decision;
  size?: "sm" | "md";
  source?: "draft" | "human";
}) {
  const { verb } = decisionLabel(decision);
  const tones = {
    APPROVE: "bg-approve-dim text-approve border-approve/30",
    REJECT: "bg-reject-dim text-reject border-reject/30",
    WATCHLIST: "bg-watch-dim text-watch border-watch/30",
  };
  const human = source === "human";
  return (
    <span
      title={human ? `${verb} · human decision` : verb}
      aria-label={human ? `${decision} human decision` : decision}
      className={`inline-flex items-center rounded-[2px] border font-bold tracking-wide ${
        size === "md" ? "px-2 py-0.5 text-[12px]" : "px-1.5 py-[1px] text-[11px]"
      } ${tones[decision]}`}
    >
      {decision}
      {human ? (
        <span className="ml-1 text-[9px] font-bold uppercase tracking-wide">
          human
        </span>
      ) : null}
    </span>
  );
}
