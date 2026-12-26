import { finalizeEvent, generateSecretKey, getPublicKey, nip19 } from "nostr-tools";
import { describe, expect, it } from "vitest";
import { parseProof, proofTemplate, PROOF_CONTENT, PROOF_KIND, signProofWithNsec } from "./proof.ts";
import { RELAY_URL } from "./relay.ts";

const patron = getPublicKey(generateSecretKey());

describe("key proofs", () => {
  it("builds the template the MCP verifies", () => {
    const t = proofTemplate(patron, 1_800_000_000);
    expect(t).toEqual({
      kind: PROOF_KIND,
      created_at: 1_800_000_000,
      tags: [["p", patron], ["relay", RELAY_URL]],
      content: PROOF_CONTENT,
    });
  });

  it("signs with a pasted nsec for that key", () => {
    const sk = generateSecretKey();
    const ev = signProofWithNsec(nip19.nsecEncode(sk), patron);
    expect(ev.pubkey).toBe(getPublicKey(sk));
    expect(parseProof(JSON.stringify(ev), patron).id).toBe(ev.id);
  });

  it("refuses an npub where an nsec belongs", () => {
    expect(() => signProofWithNsec(nip19.npubEncode(patron), patron)).toThrow(/not an nsec/);
  });

  it("refuses pasted proofs that would fail on the server", () => {
    const sk = generateSecretKey();
    const good = finalizeEvent(proofTemplate(patron), sk);
    expect(() => parseProof("{", patron)).toThrow(/valid JSON/);
    expect(() => parseProof(JSON.stringify({ ...good, kind: 1 }), patron)).toThrow(/kind 27240/);
    expect(() => parseProof(JSON.stringify(good), getPublicKey(generateSecretKey()))).toThrow(/your npub/);
    expect(() => parseProof(JSON.stringify({ ...good, created_at: good.created_at + 1 }), patron)).toThrow(/signature/);
  });
});
