/**
 * Use Cases: seven scenarios where a fast, paid, spam-free relay matters.
 *
 * Each case pairs a ChipIn-style painted banner with an inline SVG sequence
 * diagram, then five short sections: scenario, classic tactics, the Nostr
 * tactic, the Tragedy of the Commons on public relays, and how PerformantRelay
 * delivers it. A rail of picture cards at the top jumps to any case.
 */

import { useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlarmClock,
  ArrowLeftRight,
  Gauge,
  History,
  KeyRound,
  Lock,
  MessageSquareLock,
  Rocket,
  Users,
  Watch,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { TRANCHES } from "../lib/relay.ts";
import { useT, type MessageKey } from "../i18n/index.ts";

export const USE_CASE_IDS = ["bootstrap", "resumption", "login", "messaging", "wakeup", "approval", "handoff"] as const;
export type UseCaseId = (typeof USE_CASE_IDS)[number];

const ICONS: Record<UseCaseId, LucideIcon> = {
  bootstrap: Rocket,
  resumption: History,
  login: KeyRound,
  messaging: MessageSquareLock,
  wakeup: AlarmClock,
  approval: Watch,
  handoff: ArrowLeftRight,
};

type Tone = "accent" | "ok" | "amber" | "danger" | "muted";
type ActorIcon = "server" | "key" | "person" | "phone" | "browser" | "agent" | "watch" | "device";

interface Actor {
  label: MessageKey;
  icon: ActorIcon;
}

interface Step {
  from: number;
  to: number;
  label: MessageKey;
  tone?: Tone;
  dashed?: boolean;
}

interface Note {
  lane: number;
  row: number;
  label: MessageKey;
  tone?: Tone;
}

interface Diagram {
  actors: [Actor, Actor, Actor];
  steps: Step[];
  notes?: Note[];
}

const k = (s: string) => s as MessageKey;

/** Sequence diagrams, one per case. Labels are locale keys under uc.<id>.d.*. */
export const DIAGRAMS: Record<UseCaseId, Diagram> = {
  bootstrap: {
    actors: [
      { label: k("uc.bootstrap.d.a0"), icon: "key" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.bootstrap.d.a2"), icon: "server" },
    ],
    steps: [
      { from: 2, to: 1, label: k("uc.bootstrap.d.s0"), tone: "muted", dashed: true },
      { from: 0, to: 1, label: k("uc.bootstrap.d.s1"), tone: "amber" },
      { from: 1, to: 2, label: k("uc.bootstrap.d.s2"), tone: "accent" },
      { from: 2, to: 1, label: k("uc.bootstrap.d.s3"), tone: "ok" },
    ],
    notes: [{ lane: 2, row: 4, label: k("uc.bootstrap.d.n0"), tone: "ok" }],
  },
  resumption: {
    actors: [
      { label: k("uc.resumption.d.a0"), icon: "agent" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.resumption.d.a2"), icon: "agent" },
    ],
    steps: [
      { from: 0, to: 1, label: k("uc.resumption.d.s0"), tone: "amber" },
      { from: 2, to: 1, label: k("uc.resumption.d.s1"), tone: "muted", dashed: true },
      { from: 1, to: 2, label: k("uc.resumption.d.s2"), tone: "accent" },
    ],
    notes: [
      { lane: 0, row: 1, label: k("uc.resumption.d.n0"), tone: "danger" },
      { lane: 2, row: 3, label: k("uc.resumption.d.n1"), tone: "ok" },
    ],
  },
  login: {
    actors: [
      { label: k("uc.login.d.a0"), icon: "browser" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.login.d.a2"), icon: "phone" },
    ],
    steps: [
      { from: 0, to: 1, label: k("uc.login.d.s0"), tone: "accent" },
      { from: 1, to: 2, label: k("uc.login.d.s1"), tone: "accent" },
      { from: 2, to: 1, label: k("uc.login.d.s2"), tone: "ok" },
      { from: 1, to: 0, label: k("uc.login.d.s3"), tone: "ok" },
    ],
  },
  messaging: {
    actors: [
      { label: k("uc.messaging.d.a0"), icon: "person" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.messaging.d.a2"), icon: "person" },
    ],
    steps: [
      { from: 0, to: 1, label: k("uc.messaging.d.s0"), tone: "amber" },
      { from: 1, to: 2, label: k("uc.messaging.d.s1"), tone: "accent" },
      { from: 2, to: 1, label: k("uc.messaging.d.s2"), tone: "ok" },
      { from: 1, to: 0, label: k("uc.messaging.d.s3"), tone: "ok" },
    ],
    notes: [{ lane: 1, row: 4, label: k("uc.messaging.d.n0"), tone: "muted" }],
  },
  wakeup: {
    actors: [
      { label: k("uc.wakeup.d.a0"), icon: "server" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.wakeup.d.a2"), icon: "device" },
    ],
    steps: [
      { from: 2, to: 1, label: k("uc.wakeup.d.s0"), tone: "muted", dashed: true },
      { from: 0, to: 1, label: k("uc.wakeup.d.s1"), tone: "amber" },
      { from: 1, to: 2, label: k("uc.wakeup.d.s2"), tone: "accent" },
      { from: 2, to: 1, label: k("uc.wakeup.d.s3"), tone: "ok" },
    ],
    notes: [{ lane: 2, row: 4, label: k("uc.wakeup.d.n0"), tone: "ok" }],
  },
  approval: {
    actors: [
      { label: k("uc.approval.d.a0"), icon: "agent" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.approval.d.a2"), icon: "watch" },
    ],
    steps: [
      { from: 0, to: 1, label: k("uc.approval.d.s0"), tone: "amber" },
      { from: 1, to: 2, label: k("uc.approval.d.s1"), tone: "accent" },
      { from: 2, to: 1, label: k("uc.approval.d.s2"), tone: "ok" },
      { from: 1, to: 0, label: k("uc.approval.d.s3"), tone: "ok" },
    ],
    notes: [{ lane: 0, row: 4, label: k("uc.approval.d.n0"), tone: "danger" }],
  },
  handoff: {
    actors: [
      { label: k("uc.handoff.d.a0"), icon: "agent" },
      { label: k("uc.actor.relay"), icon: "server" },
      { label: k("uc.handoff.d.a2"), icon: "agent" },
    ],
    steps: [
      { from: 0, to: 1, label: k("uc.handoff.d.s0"), tone: "amber" },
      { from: 1, to: 2, label: k("uc.handoff.d.s1"), tone: "accent" },
      { from: 2, to: 1, label: k("uc.handoff.d.s2"), tone: "ok" },
      { from: 1, to: 0, label: k("uc.handoff.d.s3"), tone: "ok" },
    ],
    notes: [{ lane: 1, row: 4, label: k("uc.handoff.d.n0"), tone: "muted" }],
  },
};

const TONE: Record<Tone, string> = {
  accent: "var(--tb-accent)",
  ok: "var(--tb-ok)",
  amber: "var(--uc-amber)",
  danger: "var(--tb-danger)",
  muted: "var(--tb-muted)",
};

const LANES = [120, 360, 600];
const TOP = 64;
const ROW = 40;

function ActorGlyph({ icon, x, y }: { icon: ActorIcon; x: number; y: number }) {
  const common = { fill: "none", stroke: "var(--tb-accent)", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  const g: Record<ActorIcon, ReactNode> = {
    server: (
      <>
        <rect x={-9} y={-9} width={18} height={7} rx={2} {...common} />
        <rect x={-9} y={2} width={18} height={7} rx={2} {...common} />
        <circle cx={-5.5} cy={-5.5} r={1} fill="var(--tb-accent)" />
        <circle cx={-5.5} cy={5.5} r={1} fill="var(--tb-accent)" />
      </>
    ),
    key: (
      <>
        <circle cx={-4} cy={0} r={4.5} {...common} />
        <path d="M0.5 0 H9 M6 0 V4 M9 0 V3" {...common} />
      </>
    ),
    person: (
      <>
        <circle cx={0} cy={-4.5} r={4} {...common} />
        <path d="M-7.5 9 C-7.5 2.5 7.5 2.5 7.5 9" {...common} />
      </>
    ),
    phone: <rect x={-5.5} y={-9.5} width={11} height={19} rx={2.5} {...common} />,
    browser: (
      <>
        <rect x={-10} y={-8} width={20} height={16} rx={2.5} {...common} />
        <path d="M-10 -3.5 H10" {...common} />
      </>
    ),
    agent: (
      <>
        <rect x={-9} y={-6} width={18} height={14} rx={4} {...common} />
        <path d="M0 -6 V-10" {...common} />
        <circle cx={-3.5} cy={1} r={1.4} fill="var(--tb-accent)" />
        <circle cx={3.5} cy={1} r={1.4} fill="var(--tb-accent)" />
      </>
    ),
    watch: (
      <>
        <rect x={-6.5} y={-6.5} width={13} height={13} rx={3.5} {...common} />
        <path d="M-4 -6.5 V-10 H4 V-6.5 M-4 6.5 V10 H4 V6.5" {...common} />
      </>
    ),
    device: (
      <>
        <rect x={-8} y={-9.5} width={16} height={19} rx={5} {...common} />
        <rect x={-5} y={-5.5} width={10} height={6} rx={2} {...common} />
      </>
    ),
  };
  return <g transform={`translate(${x} ${y})`}>{g[icon]}</g>;
}

export function FlowDiagram({ id }: { id: UseCaseId }) {
  const t = useT();
  const d = DIAGRAMS[id];
  const rows = d.steps.length + (d.notes?.length ? 1 : 0);
  const bottom = TOP + rows * ROW + 6;
  const height = bottom + 14;
  const title = t(`uc.${id}.title` as MessageKey);
  return (
    <>
    <div className="uc-diagram-wrap">
    <svg
      viewBox={`0 0 720 ${height}`}
      role="img"
      aria-label={`${t("uc.diagram")}: ${title}`}
      data-diagram={id}
      className="uc-diagram h-auto w-full"
      style={{ aspectRatio: "720 / " + height }}
      fontFamily="ui-sans-serif, system-ui, sans-serif"
    >
      <defs>
        {(["accent", "ok", "amber", "danger", "muted"] as Tone[]).map((tone) => (
          <marker key={tone} id={`uc-arrow-${tone}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0 0 L10 5 L0 10 z" fill={TONE[tone]} />
          </marker>
        ))}
      </defs>
      <rect x={1} y={1} width={718} height={height - 2} rx={14} fill="var(--tb-surface-2)" stroke="var(--tb-line)" />
      {d.actors.map((a, i) => (
        <g key={i} data-actor={i}>
          <rect
            x={LANES[i] - 104}
            y={12}
            width={208}
            height={36}
            rx={10}
            fill={i === 1 ? "color-mix(in srgb, var(--tb-accent) 16%, var(--tb-surface))" : "var(--tb-surface)"}
            stroke={i === 1 ? "var(--tb-accent)" : "var(--tb-line)"}
          />
          <ActorGlyph icon={a.icon} x={LANES[i] - 84} y={30} />
          <text x={LANES[i] + 10} y={35} textAnchor="middle" fontSize={14} fontWeight={600} fill="var(--tb-ink)">
            {t(a.label)}
          </text>
          <line x1={LANES[i]} y1={48} x2={LANES[i]} y2={bottom} stroke="var(--tb-line)" strokeWidth={1.5} strokeDasharray="3 5" />
        </g>
      ))}
      {d.steps.map((s, i) => {
        const y = TOP + i * ROW + 18;
        const tone = s.tone ?? "accent";
        const dir = s.to > s.from ? 1 : -1;
        const x1 = LANES[s.from] + dir * 6;
        const x2 = LANES[s.to] - dir * 8;
        return (
          <g key={i} data-step={i}>
            <line x1={x1} y1={y} x2={x2} y2={y} stroke={TONE[tone]} strokeWidth={2.2} strokeDasharray={s.dashed ? "6 5" : undefined} markerEnd={`url(#uc-arrow-${tone})`} />
            <text x={(LANES[s.from] + LANES[s.to]) / 2} y={y - 7} textAnchor="middle" fontSize={13} fill="var(--tb-ink)">
              <tspan fill={TONE[tone]} fontWeight={700}>
                {i + 1}
              </tspan>
              {"  "}
              {t(s.label)}
            </text>
          </g>
        );
      })}
      {d.notes?.map((n, i) => {
        const y = TOP + n.row * ROW + 14;
        const tone = n.tone ?? "muted";
        return (
          <g key={`n${i}`} data-note={i}>
            <rect x={LANES[n.lane] - 100} y={y - 14} width={200} height={24} rx={12} fill="var(--tb-surface)" stroke={TONE[tone]} strokeDasharray="4 3" />
            <text x={LANES[n.lane]} y={y + 2.5} textAnchor="middle" fontSize={12.5} fontWeight={600} fill={TONE[tone]}>
              {t(n.label)}
            </text>
          </g>
        );
      })}
    </svg>
    </div>
    <div className="uc-flow-mobile" data-flow-mobile={id} role="img" aria-label={t("uc.diagram") + ": " + title}>
      <div className="flex flex-wrap gap-1.5">
        {d.actors.map((a, i) => (
          <span key={i} className={"uc-flow-actor" + (i === 1 ? " uc-flow-actor-relay" : "")}>
            {t(a.label)}
          </span>
        ))}
      </div>
      <ol className="grid gap-1.5">
        {d.steps.map((st, i) => {
          const tone = st.tone ?? "accent";
          return (
            <li key={i} className="uc-flow-step" style={{ borderLeftColor: TONE[tone] }}>
              <span className="uc-flow-num" style={{ color: TONE[tone] }}>
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">{t(st.label)}</span>
              <span className="uc-flow-route">
                {t(d.actors[st.from].label)} {st.dashed ? "⇢" : "→"} {t(d.actors[st.to].label)}
              </span>
            </li>
          );
        })}
      </ol>
      {d.notes?.length ? (
        <div className="flex flex-wrap gap-1.5">
          {d.notes.map((n, i) => (
            <span key={i} className="uc-flow-note" style={{ borderColor: TONE[n.tone ?? "muted"], color: TONE[n.tone ?? "muted"] }}>
              {t(n.label)}
            </span>
          ))}
        </div>
      ) : null}
    </div>
    </>
  );
}

const SECTIONS = [
  { id: "classic", Icon: History, tone: "muted" },
  { id: "nostr", Icon: Zap, tone: "accent" },
  { id: "commons", Icon: Users, tone: "danger" },
  { id: "performant", Icon: Gauge, tone: "ok" },
] as const;

function UseCaseCard({ id, index }: { id: UseCaseId; index: number }) {
  const t = useT();
  const Icon = ICONS[id];
  const title = t(`uc.${id}.title` as MessageKey);
  return (
    <article id={`uc-${id}`} data-usecase={id} className="card uc-case scroll-mt-4 overflow-hidden" aria-labelledby={`uc-${id}-title`}>
      <div className="grid lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <div className="relative">
          <img
            src={`/images/use-cases/${id}.webp`}
            alt={t(`uc.${id}.alt` as MessageKey)}
            width={960}
            height={720}
            loading="eager"
            decoding="async"
            className="uc-art h-full w-full object-cover"
          />
          <span className="uc-number" aria-hidden>
            {index + 1}
          </span>
        </div>
        <div className="grid content-start gap-3 p-4 sm:p-5">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-[var(--tb-accent)]">{t(`uc.${id}.tag` as MessageKey)}</p>
            <h2 id={`uc-${id}-title`} className="mt-0.5 flex items-center gap-2 text-xl font-semibold">
              <Icon size={20} aria-hidden className="shrink-0 text-[var(--tb-accent)]" />
              {title}
            </h2>
          </div>
          <div data-section="summary">
            <h3 className="uc-label">{t("uc.section.summary")}</h3>
            <p className="text-sm leading-relaxed">{t(`uc.${id}.summary` as MessageKey)}</p>
          </div>
          <FlowDiagram id={id} />
        </div>
      </div>
      <div className="grid gap-3 border-t border-[var(--tb-line)] p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-4">
        {SECTIONS.map(({ id: s, Icon: SIcon, tone }) => (
          <section key={s} data-section={s} className={`uc-panel uc-panel-${tone}`}>
            <h3 className="uc-label flex items-center gap-1.5">
              <SIcon size={14} aria-hidden />
              {t(`uc.section.${s}`)}
            </h3>
            <p className="text-sm leading-relaxed">{t(`uc.${id}.${s}` as MessageKey)}</p>
          </section>
        ))}
      </div>
    </article>
  );
}

export default function UseCases() {
  const t = useT();
  const [active, setActive] = useState<UseCaseId>(USE_CASE_IDS[0]);

  useEffect(() => {
    const hash = window.location.hash.replace("#uc-", "");
    if ((USE_CASE_IDS as readonly string[]).includes(hash)) {
      setActive(hash as UseCaseId);
      document.getElementById(`uc-${hash}`)?.scrollIntoView?.({ block: "start" });
    }
  }, []);

  const jump = (id: UseCaseId) => {
    setActive(id);
    document.getElementById(`uc-${id}`)?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    window.history.replaceState(null, "", `#uc-${id}`);
  };

  return (
    <div className="page uc-page grid max-w-[96rem] gap-5">
      <section className="grid gap-4 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-stretch">
        <div className="card flex flex-col justify-center gap-3 p-5">
          <h1 className="text-2xl font-semibold sm:text-3xl">{t("uc.title")}</h1>
          <p className="text-sm leading-relaxed text-[var(--tb-muted)]">{t("uc.lead")}</p>
          <div className="flex flex-wrap gap-2">
            <Link to="/speedometer" className="chip chip-accent">
              <Gauge size={16} aria-hidden />
              {t("uc.cta.speedometer")}
            </Link>
            <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip">
              <Zap size={16} aria-hidden />
              {t("uc.cta.trial")}
            </Link>
          </div>
        </div>
        <nav aria-label={t("uc.rail")} className="grid grid-cols-2 content-start gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {USE_CASE_IDS.map((id, i) => (
            <a
              key={id}
              href={`#uc-${id}`}
              onClick={(e) => {
                e.preventDefault();
                jump(id);
              }}
              aria-current={active === id ? "true" : undefined}
              className={`uc-thumb card ${active === id ? "uc-thumb-on" : ""}`}
            >
              <img src={`/images/use-cases/${id}.webp`} alt="" width={960} height={720} loading="eager" decoding="async" className="aspect-[4/3] w-full object-cover" />
              <span className="flex items-start gap-1.5 px-2 py-1.5 text-xs font-medium leading-snug">
                <span className="text-[var(--tb-accent)]">{i + 1}</span>
                {t(`uc.${id}.short` as MessageKey)}
              </span>
            </a>
          ))}
        </nav>
      </section>

      {USE_CASE_IDS.map((id, i) => (
        <UseCaseCard key={id} id={id} index={i} />
      ))}

      <section className="card flex flex-wrap items-center justify-between gap-3 p-5">
        <div className="flex items-center gap-2">
          <Lock size={18} aria-hidden className="text-[var(--tb-accent)]" />
          <p className="text-sm">{t("uc.closing")}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link to="/speedometer" className="chip chip-accent">
            <Gauge size={16} aria-hidden />
            {t("uc.cta.speedometer")}
          </Link>
          <Link to={`/usage?sats=${TRANCHES[0]}`} className="chip">
            <Zap size={16} aria-hidden />
            {t("uc.cta.trial")}
          </Link>
        </div>
      </section>
    </div>
  );
}
