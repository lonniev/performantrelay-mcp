/** Thematic line art for the relay usage tranches, in the dusk-teal, cyan-lantern and amber palette. */

import type { ReactNode } from "react";

export type TrancheArtId = "trial" | "steady" | "turbo" | "custom";

const CYAN = "var(--tb-accent)";
const AMBER = "var(--uc-amber)";
const LINE = "var(--tb-line)";
const MUTED = "var(--tb-muted)";

function Frame({ id, children }: { id: string; children: ReactNode }) {
  return (
    <svg viewBox="0 0 120 72" className="tranche-art" aria-hidden focusable="false" data-art={id}>
      <defs>
        <radialGradient id={`ta-glow-${id}`} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="var(--tb-accent)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="var(--tb-accent)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`ta-sky-${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--tb-accent)" stopOpacity="0.16" />
          <stop offset="100%" stopColor="var(--tb-accent)" stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <rect x="0.5" y="0.5" width="119" height="71" rx="10" fill={`url(#ta-sky-${id})`} stroke={LINE} />
      {children}
    </svg>
  );
}

/** Trial: a small starter beacon lighting its first spark. */
function Trial() {
  return (
    <Frame id="trial">
      <circle cx="60" cy="34" r="26" fill="url(#ta-glow-trial)" />
      <path d="M14 60 H106" stroke={LINE} strokeWidth="1.5" />
      <path
        d="M52 60 L55 40 H65 L68 60 Z"
        fill="color-mix(in srgb, var(--tb-accent) 22%, var(--tb-surface))"
        stroke={CYAN}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <rect x="53" y="30" width="14" height="10" rx="2" fill={CYAN} fillOpacity="0.35" stroke={CYAN} strokeWidth="1.5" />
      <path d="M51 30 L60 23 L69 30 Z" fill={AMBER} />
      <circle cx="60" cy="35" r="2.6" fill={AMBER} />
      <path d="M46 32 A16 16 0 0 1 50 22" stroke={CYAN} strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <path d="M74 32 A16 16 0 0 0 70 22" stroke={CYAN} strokeWidth="1.5" fill="none" strokeLinecap="round" />
      <path d="M60 7 l1.8 4.2 4.2 1.8 -4.2 1.8 -1.8 4.2 -1.8 -4.2 -4.2 -1.8 4.2 -1.8z" fill={AMBER} />
      <circle cx="30" cy="42" r="1.6" fill={CYAN} />
      <circle cx="90" cy="44" r="1.6" fill={CYAN} />
    </Frame>
  );
}

/** 1,000 sats: a steady relay tower pulsing outward to its clients. */
function Steady() {
  return (
    <Frame id="steady">
      <circle cx="60" cy="26" r="24" fill="url(#ta-glow-steady)" />
      <path d="M12 62 H108" stroke={LINE} strokeWidth="1.5" />
      <path
        d="M52 62 L57 30 H63 L68 62 M54 52 H66 M55.5 42 H64.5 M53 62 L66 42 M67 62 L54 42"
        stroke={CYAN}
        strokeWidth="1.6"
        fill="none"
        strokeLinejoin="round"
      />
      <circle cx="60" cy="25" r="3.2" fill={AMBER} />
      <path d="M52 29 A8 8 0 0 1 52 21 M68 29 A8 8 0 0 0 68 21" stroke={CYAN} strokeWidth="1.6" fill="none" strokeLinecap="round" />
      <path d="M46 31 A14 14 0 0 1 46 17 M74 31 A14 14 0 0 0 74 17" stroke={CYAN} strokeWidth="1.5" fill="none" strokeLinecap="round" opacity="0.8" />
      <path d="M40 33 A20 20 0 0 1 40 13 M80 33 A20 20 0 0 0 80 13" stroke={CYAN} strokeWidth="1.4" fill="none" strokeLinecap="round" opacity="0.5" />
      <circle cx="24" cy="52" r="2.2" fill={CYAN} fillOpacity="0.8" />
      <circle cx="96" cy="52" r="2.2" fill={CYAN} fillOpacity="0.8" />
      <path d="M27 51 L51 40 M93 51 L69 40" stroke={CYAN} strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
    </Frame>
  );
}

/** 10,000 sats: a high-throughput constellation of linked relay nodes. */
function Turbo() {
  const nodes: [number, number, number][] = [
    [22, 46, 2.4],
    [36, 22, 2.8],
    [60, 36, 5],
    [84, 20, 2.8],
    [98, 44, 2.4],
    [46, 56, 2.2],
    [76, 56, 2.2],
    [60, 12, 2.2],
  ];
  const links: [number, number][] = [
    [0, 1],
    [1, 2],
    [2, 3],
    [3, 4],
    [0, 5],
    [5, 2],
    [2, 6],
    [6, 4],
    [1, 7],
    [7, 3],
    [5, 6],
  ];
  return (
    <Frame id="turbo">
      <circle cx="60" cy="36" r="28" fill="url(#ta-glow-turbo)" />
      {links.map(([a, b]) => (
        <line
          key={`${a}-${b}`}
          x1={nodes[a][0]}
          y1={nodes[a][1]}
          x2={nodes[b][0]}
          y2={nodes[b][1]}
          stroke={CYAN}
          strokeWidth="1.3"
          opacity="0.75"
        />
      ))}
      <path d="M8 36 H18 M102 36 H112" stroke={AMBER} strokeWidth="1.4" strokeDasharray="3 3" opacity="0.9" />
      {nodes.map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill={i === 2 ? AMBER : CYAN} />
      ))}
      <circle cx="60" cy="36" r="9" fill="none" stroke={AMBER} strokeWidth="1.2" opacity="0.7" />
      <path d="M60.5 31.5 l-3 5 h2.8 l-1.4 4.2 4.3 -5.6 h-2.8 z" fill="var(--tb-surface)" />
    </Frame>
  );
}

/** Custom: a precision dial beside sliders. */
function Custom() {
  return (
    <Frame id="custom">
      <circle cx="38" cy="36" r="24" fill="url(#ta-glow-custom)" />
      <circle
        cx="38"
        cy="36"
        r="19"
        fill="color-mix(in srgb, var(--tb-accent) 10%, var(--tb-surface))"
        stroke={CYAN}
        strokeWidth="1.6"
      />
      {Array.from({ length: 11 }, (_, i) => {
        const a = Math.PI * (0.8 + (i * 1.4) / 10);
        const inner = i % 5 === 0 ? 12.5 : 14.5;
        return (
          <line
            key={i}
            x1={38 + Math.cos(a) * inner}
            y1={36 + Math.sin(a) * inner}
            x2={38 + Math.cos(a) * 17}
            y2={36 + Math.sin(a) * 17}
            stroke={i % 5 === 0 ? AMBER : MUTED}
            strokeWidth="1.2"
          />
        );
      })}
      <line x1="38" y1="36" x2="48" y2="25" stroke={AMBER} strokeWidth="2.2" strokeLinecap="round" />
      <circle cx="38" cy="36" r="2.6" fill={CYAN} />
      {[22, 36, 50].map((y, i) => {
        const knob = [96, 80, 90][i];
        return (
          <g key={y}>
            <line x1="70" y1={y} x2="110" y2={y} stroke={LINE} strokeWidth="3" strokeLinecap="round" />
            <line x1="70" y1={y} x2={knob} y2={y} stroke={CYAN} strokeWidth="3" strokeLinecap="round" />
            <circle cx={knob} cy={y} r="4" fill="var(--tb-surface)" stroke={i === 1 ? AMBER : CYAN} strokeWidth="1.8" />
          </g>
        );
      })}
    </Frame>
  );
}

const ART: Record<TrancheArtId, () => ReactNode> = { trial: Trial, steady: Steady, turbo: Turbo, custom: Custom };

export default function TrancheArt({ id }: { id: TrancheArtId }) {
  const Art = ART[id];
  return <Art />;
}
