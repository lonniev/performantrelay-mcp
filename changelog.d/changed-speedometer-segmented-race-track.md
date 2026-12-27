- Speedometer Race Track: each lane is now a completion-time bar split into
  one segment per attempted ping (5, 10 or 20), each segment as wide as that
  ping's full round trip, so a shorter bar finished sooner. Missed pings are
  drawn as hatched crimson penalty segments counted at a dynamic max duration
  (1.35x the slowest delivered ping, at least 350 ms), which pushes an
  unreliable relay to the right edge without shrinking healthy lanes to
  slivers. A compact legend reads "Shorter = faster · 1 segment per ping"
  with a Missed swatch.
- Winner rule: reliability first. A relay with any missed ping can never get
  the trophy, the Fastest badge or the winner banner. Among relays that
  delivered every ping, the lowest round-trip p50 wins, ties going to the
  lowest total completion time. If no relay delivered 100%, the banner says
  "No relay delivered 100% — no winner". Lane readouts show delivered over
  attempted ("4/5 · missed", "0/5 · —"), with the total completion time in
  the tooltip. The ghosted sample preview uses the same segmented bars.
