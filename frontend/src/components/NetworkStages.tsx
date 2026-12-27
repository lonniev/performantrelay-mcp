/** The race track as a picture: where each ping goes, and the selected relay's live stage timings. */

import { formatMs } from "../lib/stats.ts";
import type { RaceStage, RelayRun, RelaySummary } from "../lib/speedometer.ts";
import { useT } from "../i18n/index.ts";

export type StageName = "connect" | "write" | "delivery" | "read";
export type StageState = "idle" | "active" | "done";

/** Which network stages are underway, and which are measured, for one relay's progress. */
export function stageStates(stage: RaceStage | "waiting" | "idle"): Record<StageName, StageState> {
  switch (stage) {
    case "connecting":
      return { connect: "active", read: "idle", write: "idle", delivery: "idle" };
    case "connected":
      return { connect: "done", read: "active", write: "idle", delivery: "idle" };
    case "subscribed":
    case "ready":
      return { connect: "done", read: "done", write: "idle", delivery: "idle" };
    case "warmup":
      return { connect: "done", read: "done", write: "active", delivery: "active" };
    case "ping":
      return { connect: "done", read: "done", write: "active", delivery: "active" };
    case "done":
      return { connect: "done", read: "done", write: "done", delivery: "done" };
    default:
      return { connect: "idle", read: "idle", write: "idle", delivery: "idle" };
  }
}

const W = 176;
const H = 64;

interface NodeProps {
  x: number;
  y: number;
  w?: number;
  title: string;
  detail: string;
  value?: string;
  state?: StageState;
  kind: "browser" | "stage" | "relay";
  testId: string;
  stage?: StageName;
}

function Node({ x, y, w = W, title, detail, value, state = "idle", kind, testId, stage }: NodeProps) {
  const accent = "var(--tb-accent)";
  const stroke =
    kind === "relay" || state === "active"
      ? accent
      : state === "done"
        ? "color-mix(in srgb, var(--tb-ok) 70%, var(--tb-line))"
        : "var(--tb-line)";
  const fill =
    kind === "relay"
      ? "color-mix(in srgb, var(--tb-accent) 16%, var(--tb-surface))"
      : state === "active"
        ? "color-mix(in srgb, var(--tb-accent) 12%, var(--tb-surface-2))"
        : "var(--tb-surface-2)";
  return (
    <g
      data-testid={testId}
      data-stage={stage}
      data-state={stage ? state : undefined}
      className={state === "active" ? "stages-node stages-active" : "stages-node"}
    >
      <rect x={x} y={y} width={w} height={H} rx={12} fill={fill} stroke={stroke} strokeWidth={state === "active" || kind === "relay" ? 2 : 1.25} />
      <text x={x + 12} y={y + 25} className="stages-title" fill={kind === "relay" ? accent : "var(--tb-ink)"}>
        {title}
      </text>
      <text x={x + 12} y={y + 48} className="stages-detail" fill="var(--tb-muted)">
        {detail}
      </text>
      {value !== undefined && (
        <text
          x={x + w - 12}
          y={y + 25}
          textAnchor="end"
          className="stages-value"
          fill={value === "—" ? "var(--tb-muted)" : accent}
          data-testid={testId + "-ms"}
        >
          {value}
        </text>
      )}
    </g>
  );
}

function Arrow({ x1, x2, y, active }: { x1: number; x2: number; y: number; active?: boolean }) {
  const color = active ? "var(--tb-accent)" : "var(--tb-muted)";
  const dir = x2 > x1 ? 1 : -1;
  return (
    <g aria-hidden>
      <line x1={x1} y1={y} x2={x2 - 7 * dir} y2={y} stroke={color} strokeWidth={active ? 2.5 : 1.5} />
      <path d={"M " + (x2 - 8 * dir) + " " + (y - 5) + " L " + x2 + " " + y + " L " + (x2 - 8 * dir) + " " + (y + 5) + " Z"} fill={color} />
    </g>
  );
}

/**
 * A folded track that stays legible beside the metrics matrix:
 *
 *   Your browser (Publisher WS) → 1 Connect → 2 Write → Relay ┐
 *   Your browser (Subscriber WS) ← 4 Read ← 3 Delivery ←──────┘
 *
 * 4 Read is the subscriber's REQ → EOSE subscription check, made before any ping is published.
 */
export default function NetworkStages({
  stage,
  run,
  summary,
  relay = "PerformantRelay",
  selectable = false,
}: {
  stage: RaceStage | "waiting" | "idle";
  run: RelayRun | null;
  summary: RelaySummary | null;
  /** Name of the relay whose timings the diagram shows. */
  relay?: string;
  /** True once a race has relays to click, so the subtitle can invite a comparison. */
  selectable?: boolean;
}) {
  const t = useT();
  const states = stageStates(stage);
  const ms = (v: number | null | undefined) => (run && v !== null && v !== undefined ? formatMs(v) : "—");
  const label = t("speed.stages");
  const top = 24;
  const bottom = 140;
  const midTop = top + H / 2;
  const midBottom = bottom + H / 2;
  const xs = [6, 206, 406, 606];
  const turn = xs[3] + W + 14;
  const stroke = (s: StageState) => (s === "active" ? "var(--tb-accent)" : "var(--tb-muted)");
  return (
    <figure className="stages" data-testid="network-stages" data-race-stage={stage} data-relay={relay}>
      <figcaption className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-[var(--tb-accent)]">{label}</span>
        <span className="text-xs text-[var(--tb-muted)]" data-testid="stages-note">
          {selectable ? t("speed.stagesShowing", { relay }) : t("speed.stagesNote", { relay })}
        </span>
      </figcaption>
      <svg viewBox="0 0 824 214" className="stages-svg" role="img" aria-label={label}>
        <text x={xs[0]} y={15} className="stages-lane" fill="var(--tb-muted)">
          {t("speed.publisherLane")}
        </text>
        <text x={xs[0]} y={bottom + H + 8} className="stages-lane" fill="var(--tb-muted)" dominantBaseline="hanging">
          {t("speed.subscriberLane")}
        </text>

        <Node x={xs[0]} y={top} kind="browser" testId="node-publisher" title={t("speed.browser")} detail={t("speed.publisherWs")} />
        <Arrow x1={xs[0] + W} x2={xs[1]} y={midTop} active={states.connect === "active"} />
        <Node
          x={xs[1]}
          y={top}
          kind="stage"
          stage="connect"
          testId="stage-connect"
          title={"1 · " + t("speed.connect")}
          detail={t("speed.connectDetail")}
          value={ms(run?.connectMs)}
          state={states.connect}
        />
        <Arrow x1={xs[1] + W} x2={xs[2]} y={midTop} active={states.write === "active"} />
        <Node
          x={xs[2]}
          y={top}
          kind="stage"
          stage="write"
          testId="stage-write"
          title={"2 · " + t("speed.writeShort")}
          detail="EVENT → OK"
          value={ms(summary?.writeP50)}
          state={states.write}
        />
        <Arrow x1={xs[2] + W} x2={xs[3]} y={midTop} active={states.write === "active"} />
        <Node x={xs[3]} y={top} kind="relay" testId="node-relay" title={t("speed.relayNode")} detail={relay} />

        <path
          d={"M " + (xs[3] + W) + " " + midTop + " L " + turn + " " + midTop + " L " + turn + " " + midBottom + " L " + (xs[3] + W + 8) + " " + midBottom}
          fill="none"
          stroke={stroke(states.delivery)}
          strokeWidth={states.delivery === "active" ? 2.5 : 1.5}
        />
        <path
          d={"M " + (xs[3] + W + 9) + " " + (midBottom - 5) + " L " + (xs[3] + W + 1) + " " + midBottom + " L " + (xs[3] + W + 9) + " " + (midBottom + 5) + " Z"}
          fill={stroke(states.delivery)}
        />

        <Node
          x={xs[3]}
          y={bottom}
          kind="stage"
          stage="delivery"
          testId="stage-delivery"
          title={"3 · " + t("speed.deliveryShort")}
          detail={t("speed.deliveryDetail")}
          value={ms(summary?.deliverP50)}
          state={states.delivery}
        />
        <Arrow x1={xs[3]} x2={xs[2] + W} y={midBottom} active={states.delivery === "active"} />
        <Node
          x={xs[2]}
          y={bottom}
          kind="stage"
          stage="read"
          testId="stage-read"
          title={"4 · " + t("speed.readShort")}
          detail="REQ → EOSE"
          value={ms(run?.readMs)}
          state={states.read}
        />
        <Arrow x1={xs[2]} x2={xs[1] + W} y={midBottom} active={states.read === "active"} />
        <Node x={xs[1]} y={bottom} kind="browser" testId="node-subscriber" title={t("speed.browser")} detail={t("speed.subscriberWs")} />
        <text x={xs[0] + 4} y={midBottom + 4} className="stages-detail" fill="var(--tb-muted)">
          {t("speed.readDetail")}
        </text>
      </svg>
    </figure>
  );
}
