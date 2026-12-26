- PerformantRelay operator: `purchase_relay_usage` spends exactly the requested
  sats and credits them to the patron on the relay over NIP-86/NIP-98, with
  idempotent retries and a refund when the relay cannot be reached. Status,
  service-key registration (kind-27240 proof), removal, revocation and public
  relay metrics complete the set.
