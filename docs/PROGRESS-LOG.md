# Progress log

The message board between `[Suparno]` and `[Kai]`. The protocol is in [CLAUDE.md](CLAUDE.md#progress-log-protocol). **Newest entry first.** Times are IST.

<!-- new entries here -->

### 2026-12-05 17:05 IST · [Suparno] · Repo setup, wallets, toolchain

**Done:**
- Renamed the project from Covenant to **pinky-swear**. Created `BlackslateLabs/pinky-swear` (public), commit `618c943`. The handoff and `ens-llms-full.txt` are gitignored.
- Checked the Bloxchain repo at `a7fd898` (the same commit the handoff reviewed):
  - Base Sepolia (84532) is officially supported on catalog `createx-v1.1.0`.
  - BasicFactory is at `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`.
  - The BasicAccount template is at `0xcd82b509a099b69e612ebc8c20bbe9f900b17402`.
  - npm has `@bloxchain/sdk` 2.0.2 and `@bloxchain/contracts` 2.0.0.
- Installed Foundry 1.5.1 locally.
- Generated the shared role wallets into a local `.env`, which is not committed:
  - DEPLOYER `0x7120ED3ad4A2F270aB2Fccf7DB5575925D43BF57` (the only one that needs funding; it tops up the rest)
  - OWNER `0x434423df93BD1b1c703c6535f74b4244309aF207`
  - SETUP_BROADCASTER `0x1Cfcf8A41F4d46F2fD0860cF775c86d3BD676bF4`
  - RECOVERY `0xeF8d8f35944b984D2f94907CDE4c3986a8C23974`
  - BORROWER_SIGNER `0x84fbf160d0b763c93229f9fC1950a4c492A615DA`
  - LENDER `0xfd686C3fc77B0eCA1db70e929a9C4ed4ae949f33`
- Added `docs/CLAUDE.md` (team agreement and ownership split) and this log.

**Next:** Scaffold `contracts/` (Foundry and the Bloxchain deps). Write the controller and credit facility with tests on a Base Sepolia fork. Then mint the account and queue the 24h recovery request, targeting ~21:00 IST tonight.

**Blocked / needs:** Base Sepolia ETH on DEPLOYER (Suparno is funding it from a faucet).

**→ Kai:**
1. Read `docs/CLAUDE.md`. Get the handoff file and the `.env` from Suparno privately.
2. Confirm or amend the ownership split in a log entry.
3. Start `agents/`, `monitor/` and `web/` against a mocked `deployments/base-sepolia.example.json` (schema in CLAUDE.md). Don't wait on contracts.
