- Speedometer races are now warm races. Before the race starts, every lane
  opens its connections and subscribes (REQ to EOSE); Connect and Read stay
  visible as their own pre-race stages. The scored pings start together only
  once every lane is ready or could not get ready, and every scored ping runs
  on that already-open, already-subscribed connection, so connection setup is
  never part of a ping's round trip.
- Each ready lane sends one warm-up ping before its scored pings. It is drawn
  as a narrow outlined marker ahead of the lane, listed in Raw pings, and left
  out of the segments, lane length, p50, live leader, Fastest badge, finish
  banner and leaderboard submission. It absorbs the occasional slow first
  event on a warm connection (seen on PerformantRelay, especially after the
  idle wait for slower lanes to get ready).
- A relay that cannot connect or subscribe before the start is marked "not
  started" and left out of the race, instead of being drawn with missed-ping
  penalties. Scored pings missed by a relay that did start still count as
  misses.
- The non-English labels (fr, es, ja, zh, hi) need a native-speaker check.
