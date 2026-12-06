#!/usr/bin/env bash
# Gate 3 runbook: the live demo flows, in order.
#
#   RPC=<url> PHASE=today    bash script/gate3.sh   # loans, payments, refusals, sensitive, repay, escape, default
#   RPC=<url> PHASE=tomorrow bash script/gate3.sh   # after A's recovery request matures (6 Dec 17:15:55 IST)
#   RPC=<url> PHASE=release  bash script/gate3.sh   # B is repaid: owner swaps the controller out via relayGovernance
#   RPC=<url> PHASE=loan3    bash script/gate3.sh   # after loan 1 closes: cancel A's escape request, fund loan 3 on A
#   RPC=<url> PHASE=approve SID=<bloxTxId> bash script/gate3.sh  # lender approves a held payment on A's active loan
#   RPC=<url> PHASE=cancel  SID=<bloxTxId> bash script/gate3.sh  # lender cancels a held payment on A's active loan
#   RPC=<url> PHASE=topup    bash script/gate3.sh   # fixture customer pays A 200 (self-minted test token)
#   RPC=<url> PHASE=vendorcheck bash script/gate3.sh  # after approve: a routine 10 to the approved vendor is still refused
#   RPC=<url> PHASE=sandbox  bash script/gate3.sh   # after loan 3 is repaid and no held payment is pending: loan 4 on A, due in 30 days
#   RPC=<url> PHASE=exitb    bash script/gate3.sh   # B is released: zero its allowance to the facility, remove the lender's creditor role
#   RPC=<url> PHASE=exitb-cancel bash script/gate3.sh  # optional, after exitb: cancel B's two spare recovery activations (#3, #4)
#
# Rehearse first against an anvil fork (RPC=http://127.0.0.1:8546), then run against Base Sepolia.
# Every "refused" step is sent as a real transaction with a fixed gas limit, so it lands on chain as a
# FAILED tx; the runbook checks the local revert reason first and stops if a refusal would succeed.
# Keys come from the env file and are never printed.
# Against a live RPC every step's transactions are recorded into deployments/ (script/record-txs.mjs,
# which re-checks each hash on Base Sepolia first). Fork runs are never recorded. RECORD=0 turns it off.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${RPC:?set RPC}"
: "${PHASE:?set PHASE=today or PHASE=tomorrow}"
set -a
# shellcheck disable=SC1090
source "${ENV_FILE:-D:/Programming/pinky-swear/.env}"
set +a

FORGE=${FORGE:-$HOME/.foundry/bin/forge}
CAST=${CAST:-$HOME/.foundry/bin/cast.exe}
J=../deployments/base-sepolia.json
jget() { python -c "import json,sys;d=json.load(open('$J'));print(eval('d'+sys.argv[1]))" "$1"; }
FAC=$(jget "['contracts']['CreditFacility']")
CTRL=$(jget "['contracts']['Controller']")
A=$(jget "['accounts']['borrowerA']['basicAccount']")
B=$(jget "['accounts']['borrowerB']['basicAccount']")
SUP=$SUPPLIER_ADDRESS
VEN=$NEW_VENDOR_ADDRESS
USD=000000 # 6 decimals

# Loan terms (see Gate3.s.sol originate): due times must not precede each account's recovery maturity.
LOAN1_DUE=1796558400 # 6 Dec 2026 17:30:00 IST (A: recovery tx 3 matures 17:15:55)
LOAN2_DUE=1796574600 # 6 Dec 2026 22:00:00 IST (B: recovery tx 3 matures 17:17:36)
LOAN3_DUE=1796625000 # 7 Dec 2026 12:00:00 IST (A: spare recovery tx 4 matures 6 Dec 17:28:24)
SANDBOX_SEC=$((30 * 86400)) # loan 4 (sandbox) is due this long after the chain's latest block (A: spare recovery tx 5)

OUT=${OUT:-gate3-out}
mkdir -p "$OUT"
LOG=$OUT/steps.log
say() { echo "$*" | tee -a "$LOG"; }

if [ -z "${RECORD:-}" ]; then
  case "$RPC" in *127.0.0.1* | *localhost*) RECORD=0 ;; *) RECORD=1 ;; esac
fi
# record <record-txs.mjs args> : write a live step's txs into deployments/; a failure warns, never stops the run
record() {
  [ "$RECORD" = 1 ] || return 0
  node script/record-txs.mjs "$@" 2>&1 | tee -a "$LOG" || say "WARNING: not recorded; rerun script/record-txs.mjs $* by hand"
}

# step <name> <sig> [args...]  : broadcast one Gate3.s.sol step; stop unless every tx succeeded
step() {
  local name=$1
  shift
  say "== $name"
  "$FORGE" script script/Gate3.s.sol --rpc-url "$RPC" --broadcast --slow --sig "$@" >"$OUT/$name.txt" 2>&1 || true
  grep -E "bloxTxId|state \(|record status|outstanding|account balance|collected|fixture|approved|Hash:|Error|revert" "$OUT/$name.txt" | sed 's/^ *//' | tee -a "$LOG" || true
  grep -q "ONCHAIN EXECUTION COMPLETE & SUCCESSFUL" "$OUT/$name.txt" || {
    say "STEP FAILED: $name (see $OUT/$name.txt)"
    exit 1
  }
  # tx hashes + receipt status from forge's broadcast record of this step
  python - "broadcast/Gate3.s.sol/84532/${1%%(*}-latest.json" "$name" <<'EOF' | tee -a "$LOG"
import json, sys
b = json.load(open(sys.argv[1]))
st = {r["transactionHash"]: r["status"] for r in b["receipts"]}
for t in b["transactions"]:
    fn = t.get("function") or "?"
    print(f"{sys.argv[2]}: tx {t['hash']} status {st.get(t['hash'])} {t.get('contractName') or ''} {fn}")
EOF
  # keep this step's own copy (the next step with the same function overwrites forge's *-latest.json)
  cp "broadcast/Gate3.s.sol/84532/${1%%(*}-latest.json" "$OUT/$name.broadcast.json"
  record --broadcast "$OUT/$name.broadcast.json" --step "$name"
}

# xstep <name> <sig> : broadcast one ExitB.s.sol step (B's exit). Every step reads the chain first and skips
# what is already done, so a step that has nothing to send is reported as skipped, not failed.
# view <sig> : run a read-only ExitB function (no broadcast; needs no gas)
xview() {
  "$FORGE" script script/ExitB.s.sol --rpc-url "$RPC" --sig "$1" >"$OUT/exitb-$1.txt" 2>&1 || {
    say "EXIT CHECK FAILED: $1 (see $OUT/exitb-$1.txt): $(grep -E 'EXIT|revert|Error' "$OUT/exitb-$1.txt" | head -3 | tr '
' ' ')"
    exit 1
  }
  grep -E "EXIT:" "$OUT/exitb-$1.txt" | sed 's/^ *//' | tee -a "$LOG"
}
xstep() {
  local name=$1 sig=$2 fn
  fn=${sig%%(*}
  say "== $name"
  "$FORGE" script script/ExitB.s.sol --rpc-url "$RPC" --broadcast --slow --sig "$sig" >"$OUT/$name.txt" 2>&1 || true
  grep -E "EXIT|Hash:|Error|revert" "$OUT/$name.txt" | sed 's/^ *//' | tee -a "$LOG" || true
  if ! grep -q "ONCHAIN EXECUTION COMPLETE & SUCCESSFUL" "$OUT/$name.txt"; then
    if grep -q "Script ran successfully" "$OUT/$name.txt" && ! grep -qiE "EXIT (ABORT|FAIL)|Error:|revert" "$OUT/$name.txt"; then
      say "$name: skipped (nothing to send)"
      return 0
    fi
    say "STEP FAILED: $name (see $OUT/$name.txt)"
    exit 1
  fi
  python - "broadcast/ExitB.s.sol/84532/$fn-latest.json" "$name" <<'EOF2' | tee -a "$LOG"
import json, sys
b = json.load(open(sys.argv[1]))
st = {r["transactionHash"]: r["status"] for r in b["receipts"]}
bad = [h for h, s in st.items() if s not in ("0x1", 1, "1")]
for t in b["transactions"]:
    print(f"{sys.argv[2]}: tx {t['hash']} status {st.get(t['hash'])} {t.get('function') or '?'}")
if bad or not st:
    print(f"STEP FAILED: {sys.argv[2]} has a transaction that did not succeed")
    sys.exit(1)
EOF2
  cp "broadcast/ExitB.s.sol/84532/$fn-latest.json" "$OUT/$name.broadcast.json"
  record --broadcast "$OUT/$name.broadcast.json" --step "$name"
}

# calldata <name> <sig> [args...] : run a calldata step, echo the controller calldata, keep revert data
calldata() {
  local name=$1
  shift
  "$FORGE" script script/Gate3.s.sol --rpc-url "$RPC" --sig "$@" >"$OUT/$name.cd.txt" 2>&1
  awk '/CONTROLLER_CALLDATA/{getline; gsub(/ /,""); print; exit}' "$OUT/$name.cd.txt"
}
directdata() { awk '/ACCOUNT_DIRECT_CALLDATA/{getline; gsub(/ /,""); print; exit}' "$OUT/$1.cd.txt"; }
revertdata() { awk '/expected revert data/{getline; gsub(/ /,""); print; exit}' "$OUT/$1.cd.txt"; }

# refuse <name> <to> <calldata> <privkey> <expected error signature, or "-" for any revert>
refuse() {
  local name=$1 to=$2 data=$3 pk=$4 want=$5
  say "== REFUSED? $name"
  # Local check first, from the same sender: it MUST revert (and with `want`, if given).
  if "$CAST" call "$to" "$data" --from "$("$CAST" wallet address "$pk")" --rpc-url "$RPC" >"$OUT/$name.call.txt" 2>&1; then
    say "ABORT: $name would SUCCEED; not sending"
    exit 1
  fi
  if [ "$want" != "-" ]; then
    local sel
    sel=$("$CAST" sig "$want")
    grep -qi "${sel#0x}" "$OUT/$name.call.txt" || {
      say "expected $want ($sel) but eth_call said: $(head -c 300 "$OUT/$name.call.txt")"
      exit 1
    }
    say "local check: reverts with $want"
  else
    say "local check: reverts ($(head -c 160 "$OUT/$name.call.txt" | tr '\n' ' '))"
  fi
  "$CAST" send "$to" "$data" --gas-limit 1500000 --private-key "$pk" --rpc-url "$RPC" --json >"$OUT/$name.json" 2>"$OUT/$name.err" || true
  python - "$OUT/$name.json" "$name" <<'EOF' | tee -a "$LOG"
import json, sys
try:
    r = json.load(open(sys.argv[1]))
except Exception:
    print("NO RECEIPT for", sys.argv[2]); sys.exit(1)
st = r.get("status")
print(f"{sys.argv[2]}: tx {r['transactionHash']} status {st} (0x0 = refused on chain)")
sys.exit(0 if st in ("0x0", 0, "0") else 1)
EOF
  record --expect reverted "gate3.$name" "$(python -c "import json,sys;print(json.load(open(sys.argv[1]))['transactionHash'])" "$OUT/$name.json")"
}

if [ "$PHASE" = today ]; then
  # ---------------- loan 2 on B: the happy path
  step b01-originate "originate(address,uint256,uint256,uint64)" "$B" 2 3 "$LOAN2_DUE"
  cd1=$(calldata b02 "payCalldata(uint256,address,uint256)" 2 "$VEN" "10$USD")
  refuse b02-unknown-recipient "$CTRL" "$cd1" "$DEPLOYER_PRIVATE_KEY" "RecipientNotAllowed(address)"
  refuse b03-direct-to-account-not-broadcaster "$B" "$(directdata b02)" "$SETUP_BROADCASTER_PRIVATE_KEY" -
  cd=$(calldata b04 "payCalldata(uint256,address,uint256)" 2 "$SUP" "101$USD")
  refuse b04-over-routine-cap "$CTRL" "$cd" "$DEPLOYER_PRIVATE_KEY" "OverRoutineCap(uint256,uint256)"
  step b05-pay-supplier "pay(uint256,address,uint256)" 2 "$SUP" "100$USD"
  cd=$(calldata b06 "payCalldata(uint256,address,uint256)" 2 "$SUP" "1$USD")
  refuse b06-breaks-reserve "$CTRL" "$cd" "$DEPLOYER_PRIVATE_KEY" "ReserveViolation(uint256,uint256)"
  step b07-sensitive-request "requestSensitive(uint256,address,uint256)" 2 "$VEN" "25$USD"
  SID=$(grep -o "PENDING; bloxTxId [0-9]*" "$OUT/b07-sensitive-request.txt" | awk '{print $3}')
  step b08-sensitive-cancel "cancelSensitive(uint256,uint256)" 2 "$SID"
  step b09-fixture-customer-pays "fixtureMint(address,uint256)" "$B" "200$USD"
  cd=$(calldata b10 "payCalldata(uint256,address,uint256)" 2 "$FAC" "111$USD")
  refuse b10-overpay "$CTRL" "$cd" "$DEPLOYER_PRIVATE_KEY" "ExceedsOutstanding(uint256,uint256)"
  step b11-repay "pay(uint256,address,uint256)" 2 "$FAC" "110$USD"

  # ---------------- loan 1 on A: escape attempt, default
  step a01-originate "originate(address,uint256,uint256,uint64)" "$A" 1 3 "$LOAN1_DUE"
  step a02-pay-supplier "pay(uint256,address,uint256)" 1 "$SUP" "100$USD"
  step a03-escape-request "escapeRequest(address)" "$A"
  EID=$(grep -o "escape request PENDING; bloxTxId [0-9]*" "$OUT/a03-escape-request.txt" | awk '{print $5}')
  cd=$(calldata a04 "governanceCalldata(address,uint256)" "$A" "$EID")
  refuse a04-fast-escape-refused "$CTRL" "$cd" "$DEPLOYER_PRIVATE_KEY" "CovenantActive(address,uint256)"
  refuse a05-collect-while-active "$FAC" "$("$CAST" calldata "collect(uint256)" 1)" "$DEPLOYER_PRIVATE_KEY" "WrongState(uint256,uint8)"
  step a06-mark-escape "markEscape(uint256,uint256)" 1 "$EID"
  refuse a07-collect-before-recovery "$FAC" "$("$CAST" calldata "collect(uint256)" 1)" "$DEPLOYER_PRIVATE_KEY" "SwitchNotActive(address,uint256)"
  cd=$(calldata a08 "payCalldata(uint256,address,uint256)" 1 "$SUP" "1$USD")
  refuse a08-spending-frozen "$CTRL" "$cd" "$DEPLOYER_PRIVATE_KEY" "WrongLoanState(uint256)"
  say "escape request on A: bloxTxId $EID"
elif [ "$PHASE" = tomorrow ]; then
  step a09-activate-recovery "activateRecovery(address,uint256)" "$A" 3
  step a10-collect-capped-at-balance "collect(uint256)" 1
  step a11-fixture-customer-pays "fixtureMint(address,uint256)" "$A" "200$USD"
  step a12-collect-capped-at-debt "collect(uint256)" 1
  refuse a13-collect-after-close "$FAC" "$("$CAST" calldata "collect(uint256)" 1)" "$DEPLOYER_PRIVATE_KEY" "WrongState(uint256,uint8)"
elif [ "$PHASE" = loan3 ]; then
  # After loan 1 is CLOSED: withdraw A's escape request, then fund loan 3 on A (spare recovery request 4)
  # for the agent + sdk scene. Same terms as loans 1 and 2.
  EID=${ESCAPE_ID:-13}
  step a14-cancel-escape "cancelEscape(address,uint256)" "$A" "$EID"
  step a15-originate-loan3 "originate(address,uint256,uint256,uint64)" "$A" 3 4 "$LOAN3_DUE"
elif [ "$PHASE" = release ]; then
  # Loan 2 is repaid, so the rules come off B: the owner swaps the controller out without the 24h wait.
  step b12-release-request "escapeRequest(address)" "$B"
  RID=$(grep -o "escape request PENDING; bloxTxId [0-9]*" "$OUT/b12-release-request.txt" | awk '{print $5}')
  step b13-release-approved "release(address,uint256)" "$B" "$RID"
  say "release request on B: bloxTxId $RID"
elif [ "$PHASE" = approve ] || [ "$PHASE" = cancel ]; then
  # A held payment (a review request) on A's loan 3 is resolved by the lender. SID is the account's bloxTxId.
  : "${SID:?set SID=<bloxTxId of the held payment>}"
  LOANID=${LOANID:-3}
  if [ "$PHASE" = approve ]; then
    step a16-approve-held-payment "approveSensitive(uint256,uint256)" "$LOANID" "$SID"
  else
    step a17-cancel-held-payment "cancelSensitive(uint256,uint256)" "$LOANID" "$SID"
  fi
elif [ "$PHASE" = topup ]; then
  # FIXTURE: self-minted test token standing in for a customer payment. Never revenue.
  step a18-fixture-customer-pays "fixtureMint(address,uint256)" "$A" "200$USD"
elif [ "$PHASE" = sandbox ]; then
  # Loan 4 on A, bound to A's spare recovery request 5: a long-lived sandbox loan that stays open.
  # Needs loan 3 REPAID (one active loan per account) and no pending request on A other than recovery
  # activations (so every held payment must already be approved or cancelled). Dry-run the contract's
  # own origination check first so a blocker is named before anything is sent.
  SBX_DUE=$(( $("$CAST" block latest --field timestamp --rpc-url "$RPC") + SANDBOX_SEC ))
  say "sandbox loan 4 due $SBX_DUE (chain time + 30 days)"
  "$CAST" call "$CTRL" "checkOriginationReady(address,uint256,uint256,uint64,address)" "$A" 4 5 "$SBX_DUE" "$BORROWER_SIGNER_ADDRESS"     --rpc-url "$RPC" >"$OUT/a19-precheck.txt" 2>&1 || {
    say "ABORT: A is not ready for loan 4: $(head -c 300 "$OUT/a19-precheck.txt")"
    exit 1
  }
  # Reserve chosen so exactly 50 pUSD is spendable after the 100 is funded: in the sandbox a supplier 50
  # passes, 101 hits the routine cap, and "spend everything" (51) hits the reserve, so all three rules show.
  TOK=$(jget "['contracts']['TestToken']")
  ABAL=$("$CAST" call "$TOK" "balanceOf(address)(uint256)" "$A" --rpc-url "$RPC" | tr -d '\r' | awk '{print $1}')
  export RESERVE_PUSD=$(( ABAL / 1000000 + 100 - 50 ))
  [ "$RESERVE_PUSD" -ge 30 ] || { say "ABORT: A holds $ABAL; the sandbox reserve would be under 30"; exit 1; }
  say "sandbox loan 4 reserve $RESERVE_PUSD pUSD (A holds $ABAL; 50 spendable after funding)"
  step a19-originate-sandbox-loan4 "originate(address,uint256,uint256,uint64)" "$A" 4 5 "$SBX_DUE"
elif [ "$PHASE" = vendorcheck ]; then
  # Run after PHASE=approve: approving ONE held payment to the new vendor must not make the vendor a
  # routine recipient. The agent signs a routine 10 pUSD payment to the same vendor and the controller
  # must still refuse it with RecipientNotAllowed. Sent as a refused tx (recorded as --expect reverted).
  # VENDOR=0x... overrides the vendor (default: NEW_VENDOR_ADDRESS, the fixtures.newVendor wallet).
  LOANID=${LOANID:-3}
  VENDOR=${VENDOR:-$VEN}
  say "== a20 loan $LOANID, vendor $VENDOR"
  cd20=$(calldata a20 "payCalldata(uint256,address,uint256)" "$LOANID" "$VENDOR" "10$USD")
  [ -n "$cd20" ] || {
    say "ABORT: could not build the a20 calldata (see $OUT/a20.cd.txt)"
    exit 1
  }
  refuse a20-approved-vendor-still-not-routine "$CTRL" "$cd20" "$DEPLOYER_PRIVATE_KEY" "RecipientNotAllowed(address)"
elif [ "$PHASE" = exitb ] || [ "$PHASE" = exitb-cancel ]; then
  # B's fully clean exit (loan 2 repaid, controller already removed). All owner-signed meta-txs, relayed by B's
  # sole broadcaster (the setup broadcaster). Idempotent: re-run the same phase to resume an interrupted run.
  if [ "$PHASE" = exitb ]; then
    xview "report()"
    xstep b14-unlock-approve "unlock()" # whitelist pUSD for approve + owner sign / broadcaster relay on approve
    xstep b15-approve-zero "approveZero()" # the one approve(facility, 0)
    xstep b16-relock-approve "relock()" # approve locked again: no grant, no whitelist entry
    xstep b17-remove-creditor "removeCreditor()" # PINKY_CREDITOR removed with all its grants
    xview "verify()"
    xview "report()"
  else
    # optional: the owner cancels B's spare recovery activations (ids default 3,4; CANCEL_IDS=3,4 to change)
    xview "report()"
    xstep b18-cancel-unlock "cancelUnlock()"
    xstep b19-cancel-recovery "cancelRecovery()"
    xstep b20-cancel-relock "cancelRelock()"
    xview "report()"
  fi
else
  echo "PHASE must be today, tomorrow, release, loan3, approve, cancel, topup, vendorcheck, sandbox, exitb or exitb-cancel" >&2
  exit 1
fi
say "== $PHASE done"
