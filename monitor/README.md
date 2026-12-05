# Read-only account monitor

Use Node 24+ and run `npm ci && npm test` here, then `npm start`.
For one poll use `npm start -- --once`. Optionally set BASE_SEPOLIA_RPC_URL.
No wallet or private keys are needed.

The dashboard server can read `monitor/out/events.json` from the shared checkout.
It contains the latest MonitorEvent[] snapshot, replaced after each successful
poll (15 seconds between polls). Check file freshness before displaying it.
An empty array means no reportable observations. Failed polls retain the last file.
This is local output. A hosted dashboard needs a server route or shared storage.

The monitor rereads the deployment manifest each poll. It uses lender-gated
reads at one block, checks pending governance and recovery records, and flags
pending test-token transfers for review. A pending transfer alone does not prove
lender registration. Once the facility is configured, it reads known loans and
includes matching event names since the prior poll. Restarting resumes from
current state. Short-lived pending requests between polls can be missed.

Use [PracticalParticle's Bloxchain Protocol](https://github.com/PracticalParticle/Bloxchain-Protocol/tree/a7fd898759a3c3e39256caada302718494696967)
as the team protocol reference. Runtime account decoding uses the published
2.0.0 contracts ABI.

For the recovery run use `npm start -- --record` with one writer. The dashboard
snapshot stays at events.json. Recording also updates out/history.json atomically.
It resumes from the last successful block, stores changed snapshots and facility
log references, and flags gaps over 60 seconds. An empty snapshot clears earlier
alerts. Check receipts for transitions between polls. Archive the reviewed run
as monitor/evidence/<date>/events.json. Move any rehearsal history aside first.
ACCOUNT_RELEASED requires a settled loan, no unsettled configured loan and removal
of the controller from the account broadcasters.
