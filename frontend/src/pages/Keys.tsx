/** The patron's npub, the service keys billed to it, and revoking access. */

import { useState } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import { nip07Signer, npubToHex, type Signer } from "@tollbooth-dpyc/web";
import { NpubChip, tourTarget, useSession, useTour } from "@tollbooth-dpyc/web/react";
import FieldLabel from "../components/FieldLabel.tsx";
import KeysExplainer from "../components/KeysExplainer.tsx";
import StatusBadge from "../components/StatusBadge.tsx";
import { npubOf, parseProof, proofTemplate, signProofWith, signProofWithNsec } from "../lib/proof.ts";
import { registerRelayPubkey, revokeRelayAccess, unregisterRelayPubkey } from "../lib/relay.ts";
import { useRelayAccount } from "../lib/useRelay.ts";
import { useT } from "../i18n/index.ts";

const METHODS = ["extension", "nsec", "json"] as const;
type Method = (typeof METHODS)[number];

export default function Keys() {
  const t = useT();
  useTour("keys");
  const session = useSession();
  const account = useRelayAccount();
  const patronHex = npubToHex(session.npub);
  const funded = account.data?.funded === true;
  return (
    <div className="page grid max-w-4xl gap-4">
      <div>
        <h1 className="text-2xl font-semibold">{t("keys.title")}</h1>
        <p className="mt-1 text-sm text-[var(--tb-muted)]">{t("keys.lead")}</p>
      </div>
      <div {...tourTarget("keys.explain")}>
        <KeysExplainer />
      </div>
      <section className="card grid gap-2 p-5" {...tourTarget("keys.you")}>
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-lg font-medium">{t("keys.you")}</h2>
          {account.data && <StatusBadge status={account.data.status} />}
        </div>
        <NpubChip npub={session.npub} />
        <p className="text-sm text-[var(--tb-muted)]">{t("keys.youSays")}</p>
      </section>

      <section className="card grid gap-3 p-5" {...tourTarget("keys.service")}>
        <div>
          <h2 className="text-lg font-medium">{t("keys.registered")}</h2>
          <p className="text-sm text-[var(--tb-muted)]">{t("keys.registeredSays")}</p>
        </div>
        <KeyList keys={account.data?.child_keys ?? []} onChange={account.refresh} />
      </section>

      <section className="card grid gap-3 p-5">
        <h2 className="text-lg font-medium">{t("keys.add")}</h2>
        <p className="text-sm text-[var(--tb-muted)]">{t("keys.addSays")}</p>
        {funded ? (
          <RegisterForm patronHex={patronHex} onDone={account.refresh} />
        ) : (
          <p className="text-sm">{t("keys.needFunding")}</p>
        )}
      </section>

      {funded && account.data?.status !== "revoked" && <RevokePanel onDone={account.refresh} />}
    </div>
  );
}

function KeyList({ keys, onChange }: { keys: string[]; onChange: () => Promise<void> }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (keys.length === 0) return <p className="text-sm text-[var(--tb-muted)]">{t("keys.none")}</p>;
  const remove = async (hex: string) => {
    setBusy(hex);
    setError(null);
    try {
      await unregisterRelayPubkey(hex);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <>
      <ul className="divide-y divide-[var(--tb-line)]">
        {keys.map((hex) => (
          <li key={hex} className="flex flex-wrap items-center gap-2 py-2">
            <KeyRound size={16} aria-hidden className="text-[var(--tb-muted)]" />
            <NpubChip npub={npubOf(hex)} />
            <button type="button" className="chip ml-auto" disabled={busy !== null} onClick={() => void remove(hex)}>
              <Trash2 size={14} aria-hidden />
              {busy === hex ? t("keys.removing") : t("keys.remove")}
            </button>
          </li>
        ))}
      </ul>
      {error && <p className="text-sm text-[var(--tb-danger)]" role="alert">{error}</p>}
    </>
  );
}

function RegisterForm({ patronHex, onDone }: { patronHex: string; onDone: () => Promise<void> }) {
  const t = useT();
  const extension: Signer | null = nip07Signer();
  const [method, setMethod] = useState<Method>(extension ? "extension" : "nsec");
  const [pubkey, setPubkey] = useState("");
  const [nsec, setNsec] = useState("");
  const [json, setJson] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const proof = async () => {
    if (method === "extension") {
      if (!extension) throw new Error(t("keys.noExtension"));
      return signProofWith(extension, patronHex);
    }
    if (method === "nsec") return signProofWithNsec(nsec, patronHex);
    return parseProof(json, patronHex);
  };

  const submit = async () => {
    setBusy(true);
    setDone(null);
    setError(null);
    try {
      const event = await proof();
      const key = method === "json" && pubkey.trim() ? pubkey.trim() : event.pubkey;
      const out = await registerRelayPubkey(key, event as unknown as Record<string, unknown>);
      setDone(t("keys.done", { npub: npubOf(out.pubkey) }));
      setNsec("");
      setJson("");
      setPubkey("");
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const template = JSON.stringify({ ...proofTemplate(patronHex), pubkey: pubkey.trim() || "<service hex pubkey>" }, null, 2);

  return (
    <div className="grid gap-4">
      <div className="grid gap-2">
        <FieldLabel label={t("keys.method")} tip={t("keys.methodTip")} />
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t("keys.method")}>
          {METHODS.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={method === m}
              className={method === m ? "chip chip-on" : "chip"}
              onClick={() => setMethod(m)}
            >
              {t(`keys.method.${m}`)}
            </button>
          ))}
        </div>
      </div>

      {method === "extension" && (
        <p className="text-sm text-[var(--tb-muted)]">{extension ? t("keys.extensionSays") : t("keys.noExtension")}</p>
      )}
      {method === "nsec" && (
        <div className="grid gap-1">
          <FieldLabel htmlFor="service-nsec" label={t("keys.nsec")} tip={t("keys.nsecTip")} />
          <input
            id="service-nsec"
            className="field font-mono"
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={nsec}
            onChange={(e) => setNsec(e.target.value)}
          />
        </div>
      )}
      {method === "json" && (
        <>
          <div className="grid gap-1">
            <FieldLabel htmlFor="service-pubkey" label={t("keys.pubkey")} tip={t("keys.pubkeyTip")} />
            <input
              id="service-pubkey"
              className="field font-mono"
              spellCheck={false}
              value={pubkey}
              onChange={(e) => setPubkey(e.target.value)}
            />
          </div>
          <div className="grid gap-1">
            <div className="flex items-center justify-between gap-2">
              <FieldLabel htmlFor="service-proof" label={t("keys.json")} tip={t("keys.jsonTip")} />
              <button type="button" className="chip" onClick={() => void navigator.clipboard.writeText(template)}>
                {t("keys.template")}
              </button>
            </div>
            <textarea
              id="service-proof"
              className="field min-h-36 font-mono text-xs"
              spellCheck={false}
              placeholder={template}
              value={json}
              onChange={(e) => setJson(e.target.value)}
            />
          </div>
        </>
      )}

      <div>
        <button type="button" className="chip chip-accent" disabled={busy} onClick={() => void submit()}>
          {busy ? t("keys.working") : t("keys.submit")}
        </button>
      </div>
      {done && <p className="text-sm text-[var(--tb-ok)]" role="status">{done}</p>}
      {error && <p className="text-sm text-[var(--tb-danger)]" role="alert">{error}</p>}
    </div>
  );
}

function RevokePanel({ onDone }: { onDone: () => Promise<void> }) {
  const t = useT();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const revoke = async () => {
    setError(null);
    try {
      await revokeRelayAccess();
      setNote(t("keys.revoked"));
      setAsking(false);
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  return (
    <section className="card danger-zone grid gap-2 p-5" {...tourTarget("keys.revoke")}>
      <h2 className="text-lg font-medium">{t("keys.revoke")}</h2>
      <p className="text-sm text-[var(--tb-muted)]">{t("keys.revokeSays")}</p>
      <div className="flex flex-wrap gap-2">
        {asking ? (
          <>
            <button type="button" className="chip chip-danger" onClick={() => void revoke()}>
              {t("keys.revokeConfirm")}
            </button>
            <button type="button" className="chip" onClick={() => setAsking(false)}>
              {t("keys.revokeCancel")}
            </button>
          </>
        ) : (
          <button type="button" className="chip" onClick={() => setAsking(true)}>
            {t("keys.revoke")}
          </button>
        )}
      </div>
      {note && <p className="text-sm" role="status">{note}</p>}
      {error && <p className="text-sm text-[var(--tb-danger)]" role="alert">{error}</p>}
    </section>
  );
}
