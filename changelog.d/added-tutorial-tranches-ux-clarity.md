- Usage: the tranche pills are now four compact, selectable tranche cards
  (Trial, Steady, High throughput, Custom), each with thematic SVG art, its
  sats and approximate event volume, and an accent ring when selected. A
  three-step strip at the top shows Tollbooth Credits → relay usage tranche →
  publishing on wss://performant.tollbooth-dpyc.org, and says what is bought.
- Relay event budget: Usage and Overview now show the signed-in npub's prepaid
  relay budget (sats left, events left, a Remaining / Consumed / Purchased bar)
  beside the Tollbooth Credits wallet with a Top up Credits link. A "Relay"
  budget chip sits beside the Credits chip in the header.
- Keys: a compact explainer says the page authorizes which pubkeys may publish
  on the relay budget: the primary npub (automatic) and optional service keys
  for bots, MCP servers, NWC signers and apps.
- Tutorial: the Guide is now the Tutorial, linked from the signed-in nav and
  the footer, covering sign-in, Credits, a usage tranche, optional service
  keys, the relay URL, and the Speedometer and SLA. The live guided tours from
  @tollbooth-dpyc/web now run on each page, with the Live tutorial switch and
  replay on the Profile, as on the other Tollbooth front ends.
- Overview hero: the Use Case #6 painted banner (approvals) sits behind the
  hero text under a dusk scrim.
- Fixed the live SLA on Overview and the SLA page: the public metrics call
  sent an empty npub, which get_relay_metrics rejects. The call is now made
  without npub. When latency has no samples yet in the relay's current wake
  window, or the metrics call fails, the pages say why instead of "Metrics are
  unavailable right now."
- All six locales carry the new copy.
