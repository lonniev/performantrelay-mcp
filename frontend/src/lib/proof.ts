/**
 * The kind-27240 proof a separate signing key gives before it is billed to the
 * patron's relay account. The MCP verifies the same shape
 * (performantrelay_mcp/key_proof.py).
 */

import { finalizeEvent, nip19, verifyEvent, type EventTemplate, type VerifiedEvent } from "nostr-tools";
import type { Signer } from "@tollbooth-dpyc/web";
import { RELAY_URL } from "./relay.ts";

export const PROOF_KIND = 27240;
export const PROOF_CONTENT = "performantrelay:register";

export function proofTemplate(patronHex: string, createdAt = Math.floor(Date.now() / 1000)): EventTemplate {
  return {
    kind: PROOF_KIND,
    created_at: createdAt,
    tags: [
      ["p", patronHex],
      ["relay", RELAY_URL],
    ],
    content: PROOF_CONTENT,
  };
}

/** Sign with a pasted nsec. The key stays in this function; nothing stores it. */
export function signProofWithNsec(nsec: string, patronHex: string): VerifiedEvent {
  const decoded = nip19.decode(nsec.trim());
  if (decoded.type !== "nsec") throw new Error("That is not an nsec.");
  return finalizeEvent(proofTemplate(patronHex), decoded.data);
}

export async function signProofWith(signer: Signer, patronHex: string): Promise<VerifiedEvent> {
  return signer.signEvent(proofTemplate(patronHex));
}

/** Read a pasted signed event, refusing anything that would fail on the server. */
export function parseProof(json: string, patronHex: string): VerifiedEvent {
  let event: unknown;
  try {
    event = JSON.parse(json);
  } catch {
    throw new Error("The proof is not valid JSON.");
  }
  const e = event as VerifiedEvent;
  if (!e || typeof e !== "object" || e.kind !== PROOF_KIND || e.content !== PROOF_CONTENT) {
    throw new Error(`The proof must be kind ${PROOF_KIND} with content "${PROOF_CONTENT}".`);
  }
  const p = e.tags?.find((t) => t[0] === "p")?.[1];
  if (p !== patronHex) throw new Error("The proof does not name your npub.");
  if (!verifyEvent(e)) throw new Error("The proof's signature does not verify.");
  return e;
}

/** The hex key a proof will register, for the confirmation line. */
export function npubOf(hex: string): string {
  return nip19.npubEncode(hex);
}

