# Gate 2 preflight (5 Dec 2026, Base Sepolia 84532)

## Wallet balances before Gate 2 (18:30:10 IST, block 67768708, gas price 0.006 gwei)

| Wallet | Address | ETH |
|---|---|---|
| DEPLOYER | 0x7120ED3ad4A2F270aB2Fccf7DB5575925D43BF57 | 0.014798805480808560 |
| OWNER | 0x434423df93BD1b1c703c6535f74b4244309aF207 | 0.001806170026956326 |
| SETUP_BROADCASTER | 0x1Cfcf8A41F4d46F2fD0860cF775c86d3BD676bF4 | 0.001958852797659001 |
| LENDER | 0xfd686C3fc77B0eCA1db70e929a9C4ed4ae949f33 | 0.001988506375779040 |
| BORROWER_SIGNER | 0x84fbf160d0b763c93229f9fC1950a4c492A615DA | 0 |
| RECOVERY | 0xeF8d8f35944b984D2f94907CDE4c3986a8C23974 | 0 |

No top-ups were needed for Gate 2 itself. The estimated total was 0.00032 ETH for `run()` and 0.0000092 ETH for `finish()`, and every signing wallet held at least 0.0018 ETH.

## Simulations against the live RPC (no broadcast)

1. **Single-run script (as merged in c54fb6d), 18:3x IST: FAILED. Nothing was broadcast.**
   - On both accounts, `updateBroadcasterApprovalWithMetaTx` → `txApprovalWithMetaTx` reverted with `MetaTxRecordMismatchStoredTx(11)` (A) and `MetaTxRecordMismatchStoredTx(10)` (B).
   - Cause: the owner signed a record built in the script's pre-run. That record carried the pre-run's `releaseTime` (1796562016), not the timestamp of the mined request.
   - Fix: split the script into `run()` / `finish()` (commit 69b0cd1), plus a regression fork test (d8e415d).
2. **`run()`: clean.** It would create broadcaster-update requests A #11 and B #10. Estimated total gas 29,417,069 at 0.011 gwei ≈ 0.000323587759 ETH.
3. **`finish()` (after `run()` was mined), 20:40:19 IST: clean.** "controller is sole broadcaster" on A (#11) and B (#10). Estimated total gas 835,150 ≈ 0.00000918665 ETH.

Fork suite before broadcasting (time-warped, not live): `Ran 2 test suites in 406.82s (412.34s CPU time): 30 tests passed, 0 failed, 0 skipped (30 total tests)`.
