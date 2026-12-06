# pinky-swear 🤙

**Short-term credit for AI agents. Their own wallet keeps the promise.**

**Live dashboard: [pinky-swear.blackslate.me/#live](https://pinky-swear.blackslate.me/#live)**: every account, loan and payment below, read straight from Base Sepolia.

**ETHGlobal submission and demo video: [ethglobal.com/showcase/pinky-swear-gcya6](https://ethglobal.com/showcase/pinky-swear-gcya6)**

**Check it in a minute:**
- **Try to break it** on the dashboard: play the agent and see the deployed contracts refuse you. It's a simulation, so nothing is sent.
- **Read the rules off the chain:** *who can do what* lists every role and grant at a pinned block.
- **Reviewing with an AI?** Start at [For AI reviewers](#for-ai-reviewers): every claim is mapped to its code lines, tests and transactions.
- **Verify every claim without keys:** `npm ci --prefix sdk && node sdk/verify.ts` (see [Check it yourself](#check-it-yourself)).

![The pinky-swear landing page](docs/img/landing.png)

An AI agent running a business often needs cash *before* its customer pays. No sane lender hands money to a bot that can send it anywhere. Pinky Swear lets the agent borrow anyway. For the length of the loan, it puts enforceable house rules on its **own** [Bloxchain](https://github.com/PracticalParticle/Bloxchain-Protocol) `BasicAccount`:

- Routine supplier payments go through fast: the agent signs, and a restricted controller checks and relays them.
- Sensitive payments become real pending requests that only the lender can approve or cancel.
- Bad payments are refused: unknown recipients, anything over the routine cap, anything that would break the cash reserve.
- Swapping out the controller to escape the rules is a visible 24-hour request, and it counts as a default.
- On default, the lender can recover **at most what is owed**. Nobody gets an unchecked key.
- Repay, and the rules come off.

The borrower agent compares feasible financing offers. Gemini selected Offer B for the Loan 3 fixture, paying 5 pUSD more for 10 pUSD of headroom above the reserve after both purchases. Deterministic checks validate eligibility and funded terms. The Controller and BasicAccount govern every payment. See the [frozen decision](agents/evidence/loan3-decision.json) and [runbook](agents/README.md).

Everything below runs on **Base Sepolia** (chain 84532), on official `BasicFactory` clones from the Bloxchain catalog `createx-v1.1.0`. The money is **pUSD, a test token with no value**. The "customer payments" are self-minted fixtures, not revenue.

## ParticleCS prize: requirements and evidence

| Requirement | Where it is |
|---|---|
| Latest public `@bloxchain/contracts` and `@bloxchain/sdk`, with official deployment addresses | contracts **2.0.0** and sdk **2.0.2** ([`sdk/package.json`](sdk/package.json), [`contracts/package.json`](contracts/package.json)), catalog `createx-v1.1.0`. The SDK drives every payment ([Built with Bloxchain](#built-with-bloxchain)). |
| Deployed on a supported network, with at least one governed Account | Base Sepolia (84532). **Two** governed `BasicAccount`s, both official `BasicFactory` clones: A [`0x6ed2…8f36`](https://sepolia.basescan.org/address/0x6ed239a73eb39b294fc3f1d4ce40e26945538f36) and B [`0xbe4c…25f5`](https://sepolia.basescan.org/address/0xbe4ca2cfb1006c291fe21ef3c9b44852e6e425f5). `verify.ts` checks their bytecode against the official implementation. |
| Multi-actor governance: coordination, review, enforced rules, composed with a financial application | Four actors per account: agent, lender, owner, Controller ([Who can do what](#who-can-do-what)). Review: the lender approves or cancels held payments. Rules: [Which layer enforces each rule](#which-layer-enforces-each-rule). The financial application is a credit facility. |
| Public repo with setup, architecture and explorer links | [How it works](#how-it-works) (architecture), [What's in the repo](#whats-in-the-repo) (setup), and [Evidence](#evidence-allowed-and-refused-on-chain) (BaseScan links for every step). |
| Demo video (2–4 min), showing an allowed and a rejected action enforced on chain | Video: on the [ETHGlobal showcase page](https://ethglobal.com/showcase/pinky-swear-gcya6). Allowed: [supplier payment](https://sepolia.basescan.org/tx/0xfe5f42de20463bce67900e6e4ce3b50810a1f4f50b9e297dc7e4bf3f8ffc2048). Rejected: [unknown recipient](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd), and [bypassing the Controller](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313), refused by the `BasicAccount` itself. |
| Root `FEEDBACK.md` and the Builder Feedback Form | [`FEEDBACK.md`](FEEDBACK.md): 7 points, including SDK issues with source line links. Form: *confirmed here at submission*. |

**At a glance:**
- chain 84532 · Controller [`0x5111…FAFe`](https://sepolia.basescan.org/address/0x5111a84662C6671E3DDA0B915B66085765AaFAFe) · CreditFacility [`0x6392…9B4f`](https://sepolia.basescan.org/address/0x6392F37CeA059e05C60B2d3cFc88A5EeE6719B4f) · RecoverySwitch [`0xac86…Bd9A`](https://sepolia.basescan.org/address/0xac86765ee9aB9eC3ae5bD6d507a0Dc006300Bd9A) · pUSD (test token) [`0xf4c3…7488`](https://sepolia.basescan.org/address/0xf4c3064B16294b8783623406EF8e35b6A9257488)
- 76 recorded transactions across 4 loans; 11 runbook steps were refused on chain, each with its error name.
- 95 tests: 30 on a fork, 65 unit (SDK 38, agents 10, monitor 6, web 11).
- Keyless check: `node sdk/verify.ts`.

## Who uses what

- **The borrower agent** uses the TypeScript SDK in [`sdk/`](sdk/). It builds a typed `PaymentIntent`, and `pay()` signs it and relays it through the Controller; there's no generic "send money" tool. The demo agent is [`agents/demo.mjs`](agents/demo.mjs).
- **The lender** funds loans, approves or cancels held payments and collects on default. In this demo those actions are scripted in [`contracts/script/gate3.sh`](contracts/script/gate3.sh); a lender console is on the [roadmap](#roadmap).
- **Anyone else**, including a judge, uses the website. It's a read-only view of the chain, plus *Try to break it*, where you act as the agent against the live contracts without sending anything. They can also run [`node sdk/verify.ts`](#check-it-yourself), which needs no keys.

## How it works

```mermaid
flowchart LR
  agent["Agent (agents/)<br/>picks offers, asks to pay"] -- "PaymentIntent<br/>(no keys, no calldata)" --> sdk["sdk/<br/>signs the borrower meta-tx"]
  sdk -- "relayPayment" --> ctl["Controller<br/>sole broadcaster:<br/>recipient, cap, reserve"]
  ctl -- "meta-tx" --> acct["Borrower's BasicAccount<br/>(official clone)"]
  acct -- "pUSD" --> sup["Supplier"]
  lender["Lender"] -- "originate / collect" --> fac["CreditFacility<br/>loan state, debt cap"]
  acct -. "24h recovery request,<br/>queued before the loan" .-> sw["RecoverySwitch"]
  fac -- "collect needs switch on<br/>+ default trigger" --> sw
  mon["monitor/ + web dashboard"] -. "read only" .-> acct & fac & ctl
```

1. **Setup.** The owner mints the account from the official factory. A 24-hour recovery request is queued on it, and the borrower can't cancel it. It targets a tiny immutable `RecoverySwitch`, so the loan contracts could be redeployed without restarting the clock.
2. **Adoption.** The `Controller` becomes the account's only broadcaster, and the account approves the facility to pull pUSD, so the lender can collect on default without the borrower's help.
3. **Origination.** The lender funds a loan only if the controller confirms the account is locked down: the controller is the sole broadcaster, the only pending requests are recovery ones, and the recovery request matures before the due date and before any escape request could complete.
4. **Spending.** The agent's SDK signs a Bloxchain meta-transaction. The controller relays it only if the recipient is allowed, the amount is under the routine cap and the reserve stays intact. Anything else reverts with a named error.
5. **Review.** A payment to a new vendor becomes a time-locked request that only the lender can approve or cancel.
6. **Default.** Overdue, or an escape attempt, defaults the loan. Once the recovery request matures, the lender collects `min(debt, balance, allowance)` and nothing more.
7. **Release.** Once the loan is repaid, the controller relays the owner's governance again, and the rules come off at once.

Contracts: [`contracts/`](contracts/). Read surface and off-chain types: [`docs/INTERFACES.md`](docs/INTERFACES.md).

## Who can do what

Read from the chain, not from our docs: account A at block 68,082,410, as the lender (the account's role getters only answer a role holder). Each ✘ links to the refused transaction on Base Sepolia where we have one; a ✘ without a link is a grant that simply does not exist on the account.

**Agent (borrower signer)**
- ✔ Sign a routine payment to an approved supplier, for the Controller to relay.
- ✔ File a held payment (a new vendor) for the lender to approve or cancel.
- ✘ Pay a recipient the loan never approved: [refused](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd)
- ✘ Pay over the routine cap: [refused](https://sepolia.basescan.org/tx/0xc4003e2fb3892cea541fe50cd2cd287359e8c00dd3cb8888b3f28cc4e2e3bab2)
- ✘ Pay anything that breaks the cash reserve: [refused](https://sepolia.basescan.org/tx/0x586eb8cd2d9debaf4b50a959244463f3b00be80b297e9962f5212323c5382f61)
- ✘ Repay more than is owed: [refused](https://sepolia.basescan.org/tx/0x59993a87957e276eb90c7f204533db56e32c3c1835d64b393e4cd533170bb04b)
- ✘ Spend after the loan has defaulted: [refused](https://sepolia.basescan.org/tx/0xb81998fb478a91f557e1759d60328c1ee9412000ad724d11e6c50168573bf24e)
- ✘ Approve its own held payment, send ETH, or approve a token allowance: no such grant exists.

**Lender**
- ✔ Approve, or cancel, a payment the agent has requested.
- ✔ Queue and approve the recovery switch, `activate(loanId)` on the RecoverySwitch and nothing else.
- ✔ Collect on default, up to what is owed (`min(debt, balance, allowance)`, enforced in `CreditFacility`).
- ✘ Start a payment itself: no such grant exists.
- ✘ Collect while the loan is active: [refused](https://sepolia.basescan.org/tx/0x4474c2874cb9a916378020f37ac7731b4335bf0ca34ada32aa54bc538e21500e)
- ✘ Collect before recovery has matured: [refused](https://sepolia.basescan.org/tx/0x942768bb9fea16577f3dafbc642405fe857d72b464b4e8f09d44174fe5224a66)
- ✘ Collect more than is owed: capped in the contract. Live: [30](https://sepolia.basescan.org/tx/0x61e5437a09c25448b0781ed8590b998a6d932c5b98f3e7507815fe5e6c7d4313) then [80](https://sepolia.basescan.org/tx/0x71971e0f0928068eb0a570517557d657ad65e1f0db310935a8c07e997dd46b84) = the 110 owed, and a third collection [refused](https://sepolia.basescan.org/tx/0x58b6240eaf1ccec01845b5180f8cb34ca89f9003084548cdc37f711959046aa2).
- ✘ Cancel the recovery request: nobody holds that grant.

**Owner**
- ✔ Ask to swap out the Controller: a visible 24-hour [request](https://sepolia.basescan.org/tx/0xe981322cc6e93fee493efccff3623bf6cbc733887933e8a1967b3c380e58bf62), which defaults the loan.
- ✔ Take the rules off once the loan is repaid ([request](https://sepolia.basescan.org/tx/0x19464ec614f931a019dc63a74c4fd99d7627b2f3a2fbdd66af95b38e09adf67c), [approval](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf)).
- ✘ Swap the Controller out fast, or change roles and guards, while a loan is active: the Controller [refuses to relay it](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35).
- ✘ Move the account's funds: the owner holds no transfer grant.

**Controller** (the account's sole broadcaster)
- ✔ Relay a signed payment, and the lender's signed approvals, once its checks pass.
- ✘ Relay an unapproved recipient, an over-cap payment, or one that breaks the reserve: refused ([recipient](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd), [cap](https://sepolia.basescan.org/tx/0xc4003e2fb3892cea541fe50cd2cd287359e8c00dd3cb8888b3f28cc4e2e3bab2), [reserve](https://sepolia.basescan.org/tx/0x586eb8cd2d9debaf4b50a959244463f3b00be80b297e9962f5212323c5382f61)).
- ✘ Relay owner governance during a loan: [refused](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35).

**Anyone else**
- ✔ Hand the Controller a payment the agent signed (they cannot change it), and read the public state.
- ✔ The shared recovery wallet can start a 24-hour ownership transfer; it holds no payment grant.
- ✘ Push a signed payment straight at the account, skipping the Controller: [refused, not a broadcaster](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313)

The same read, reduced to the permissions that matter (generated from [`roles-A.json`](deployments/evidence/roles-A.json) by `node sdk/roles.ts A --md`):

| Role | Wallet | `transfer` on pUSD | `activate` on RecoverySwitch | Other entry points |
|---|---|---|---|---|
| OWNER_ROLE | owner | none | none | 24 built-in governance functions |
| BROADCASTER_ROLE | Controller | relay request+approve, relay approve | none | 17 built-in governance functions |
| RECOVERY_ROLE | recovery | none | none | `transferOwnershipRequest`, `transferOwnershipDelayedApproval`, `transferOwnershipCancellation`, `executeTransferOwnership` |
| PINKY_CREDITOR | lender | cancel, sign approve | request, approve | `executeWithTimeLock`, `approveTimeLockExecution`, `approveTimeLockExecutionWithMetaTx`, `cancelTimeLockExecution` |
| PINKY_OPERATOR | borrower signer (agent) | request, sign request+approve | none | `requestAndApproveExecution`, `executeWithTimeLock` |

On the account, `transfer` is allowlisted to the pUSD token only and `activate` to the RecoverySwitch only. Nobody holds a native-transfer or token-approve grant, and the account has approved the facility for pUSD. The 26 checks against `Controller.checkOriginationReady` and the Gate 2 grants pass on both accounts (`checks` in the JSON). To reproduce: `cd sdk && npm ci && node roles.ts A` (or `B`). It only reads the chain, and it writes the block number, hash and timestamp it used.

Account B was released after loan 2 was repaid, so its broadcaster is the retired setup relayer rather than the Controller ([`roles-B.json`](deployments/evidence/roles-B.json), block 68,082,365). The grants are otherwise the same.

## Live on Base Sepolia

| | Address |
|---|---|
| Controller | [`0x5111…FAFe`](https://sepolia.basescan.org/address/0x5111a84662C6671E3DDA0B915B66085765AaFAFe) |
| CreditFacility | [`0x6392…9B4f`](https://sepolia.basescan.org/address/0x6392F37CeA059e05C60B2d3cFc88A5EeE6719B4f) |
| RecoverySwitch | [`0xac86…Bd9A`](https://sepolia.basescan.org/address/0xac86765ee9aB9eC3ae5bD6d507a0Dc006300Bd9A) |
| TestToken (pUSD) | [`0xf4c3…7488`](https://sepolia.basescan.org/address/0xf4c3064B16294b8783623406EF8e35b6A9257488) |
| Account A (BasicAccount) | [`0x6ed2…8F36`](https://sepolia.basescan.org/address/0x6ed239a73eb39b294fc3f1d4ce40e26945538f36) |
| Account B (BasicAccount) | [`0xbE4C…25F5`](https://sepolia.basescan.org/address/0xbE4Ca2CFB1006c291FE21eF3c9B44852E6E425F5) |

Every address, role and transaction hash is in [`deployments/base-sepolia.json`](deployments/base-sepolia.json). The receipts, fetched back from the chain, are in [`deployments/evidence/`](deployments/evidence/).

The [live dashboard](https://pinky-swear.blackslate.me/#live) (`web/`) reads all of this straight from the chain:

![Accounts A and B on the live dashboard](docs/img/live-accounts.png)

## Evidence: allowed and refused, on chain

Both loans use the same terms: borrow 100 pUSD, repay 110, keep a 30 pUSD reserve, routine cap 100, one approved supplier. Refused steps were checked with `eth_call` for the expected error first, then sent anyway, so the refusal is a failed transaction on chain.

**Loan 2 on account B: the happy path (5 Dec, live)**

| Step | Result | Tx |
|---|---|---|
| Lender funds loan 2 | ✅ | [0xa5f3…f657](https://sepolia.basescan.org/tx/0xa5f3f5f34a3ba03970efd07e9a75783167840dcc1205f628fc00958148b3f657) |
| Pay a recipient the loan never approved | ❌ `RecipientNotAllowed` | [0xa4da…bbd](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd) |
| The old setup relayer pushes a signed payment straight to the account | ❌ not a broadcaster | [0x0405…4313](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313) |
| Pay 101, over the routine cap | ❌ `OverRoutineCap` | [0xc400…bab2](https://sepolia.basescan.org/tx/0xc4003e2fb3892cea541fe50cd2cd287359e8c00dd3cb8888b3f28cc4e2e3bab2) |
| Pay the supplier 100 | ✅ | [0xfe5f…2048](https://sepolia.basescan.org/tx/0xfe5f42de20463bce67900e6e4ce3b50810a1f4f50b9e297dc7e4bf3f8ffc2048) |
| Pay 1 more, breaking the 30 reserve | ❌ `ReserveViolation` | [0x586e…2f61](https://sepolia.basescan.org/tx/0x586eb8cd2d9debaf4b50a959244463f3b00be80b297e9962f5212323c5382f61) |
| Pay a new vendor 25 → held for the lender | ⏸ pending | [0x07d4…ceb8](https://sepolia.basescan.org/tx/0x07d4fbbb05f0c339a69fc2cad4be16863dd1322c3ebae21eeb6d84562eb1ceb8), [0x14aa…8171](https://sepolia.basescan.org/tx/0x14aae40fee06a0b43f08232b25a79a74efc80e92d0f413b210e7b5e65fb98171) |
| Lender cancels it | ✅ cancelled | [0x88a9…5b1d](https://sepolia.basescan.org/tx/0x88a980b6b6439620505a641ea3bf185620639a88971ceacddc4cf62c71f05b1d), [0x89a9…5bf2](https://sepolia.basescan.org/tx/0x89a944459189911ef2aac07396c4ae5533474134d67f690d389b4ad73fda5bf2) |
| Test customer pays B 200 (fixture) | ✅ | [0x3f74…bf12](https://sepolia.basescan.org/tx/0x3f745adf3d680991c831693cdbd5a477532d2375cb2139b828aa96a417f9bf12) |
| Repay 111, more than owed | ❌ `ExceedsOutstanding` | [0x5999…b04b](https://sepolia.basescan.org/tx/0x59993a87957e276eb90c7f204533db56e32c3c1835d64b393e4cd533170bb04b) |
| Repay 110 → loan 2 REPAID | ✅ | [0x7437…c2f8](https://sepolia.basescan.org/tx/0x7437a586bb47c1cf3eb1fdda21c3e57fc3eb8e996c92138b6cbe723d46acc2f8) |
| Owner removes the controller: no wait, because the loan is repaid | ✅ rules off | [0x1946…f67c](https://sepolia.basescan.org/tx/0x19464ec614f931a019dc63a74c4fd99d7627b2f3a2fbdd66af95b38e09adf67c), [0x8b62…b7cf](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf) |

**Loan 1 on account A: escape attempt and default (5 Dec, live)**

| Step | Result | Tx |
|---|---|---|
| Lender funds loan 1 | ✅ | [0x745a…ef5a](https://sepolia.basescan.org/tx/0x745a3579250bf82acfff708f988480ce8b7fd1a1a499c6e61bf4dbaec282ef5a) |
| Pay the supplier 100 | ✅ | [0xd554…008b](https://sepolia.basescan.org/tx/0xd554e695225434d57276f71b829aecbfb71a2c8bc108636e58c9a923b7c1008b) |
| Owner asks to remove the controller → a visible 24-hour request | ⏸ pending | [0xe981…bf62](https://sepolia.basescan.org/tx/0xe981322cc6e93fee493efccff3623bf6cbc733887933e8a1967b3c380e58bf62) |
| The fast way out, through the controller | ❌ `CovenantActive` | [0x14fb…2b35](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35) |
| Lender collects while the loan is active | ❌ `WrongState` | [0x4474…500e](https://sepolia.basescan.org/tx/0x4474c2874cb9a916378020f37ac7731b4335bf0ca34ada32aa54bc538e21500e) |
| The escape attempt defaults the loan | ✅ DEFAULTED | [0xd340…936a](https://sepolia.basescan.org/tx/0xd34065ea959fabe8529d5a8274f253acdc26ee4ac235c167b5744ea1c01f936a) |
| Lender collects before recovery matures | ❌ `SwitchNotActive` | [0x9427…4a66](https://sepolia.basescan.org/tx/0x942768bb9fea16577f3dafbc642405fe857d72b464b4e8f09d44174fe5224a66) |
| A tries to spend after the default | ❌ `WrongLoanState` | [0xb819…f24e](https://sepolia.basescan.org/tx/0xb81998fb478a91f557e1759d60328c1ee9412000ad724d11e6c50168573bf24e) |

**Loan 1, continued: recovery, capped at the debt (6 Dec, live)**

| Step | Result | Tx |
|---|---|---|
| The 24-hour recovery request matures; the lender switches recovery on | ✅ | [0x630e…5b42](https://sepolia.basescan.org/tx/0x630ecfd400369ca2689117c4c43fd2e6585112a37e22e5f896fb5fcf2f1e5b42) |
| Lender collects: 30, all A holds (capped at the balance) | ✅ | [0x61e5…4313](https://sepolia.basescan.org/tx/0x61e5437a09c25448b0781ed8590b998a6d932c5b98f3e7507815fe5e6c7d4313) |
| Test customer pays A 200 (fixture) | ✅ | [0x82a5…bfa](https://sepolia.basescan.org/tx/0x82a59b9b5e6e2d0a3c99fbe117f9ef3df2728587eaa003f855c1acf774955bfa) |
| Lender collects again: only 80, what is still owed (capped at the debt; 120 stays with A) | ✅ loan 1 CLOSED | [0x7197…6b84](https://sepolia.basescan.org/tx/0x71971e0f0928068eb0a570517557d657ad65e1f0db310935a8c07e997dd46b84) |
| A third collection | ❌ `WrongState` | [0x58b6…46aa2](https://sepolia.basescan.org/tx/0x58b6240eaf1ccec01845b5180f8cb34ca89f9003084548cdc37f711959046aa2) |

**Loan 3 on account A: the agent's loan, end to end (6 Dec, live)**

| Step | Result | Tx |
|---|---|---|
| Owner withdraws the old escape request | ✅ | [0xc562…fa46](https://sepolia.basescan.org/tx/0xc5629d3bdb7673a051a35a12b51a8fee56584a0be5f5da6ce994b343448bfa46) |
| Lender funds loan 3 on the terms the agent chose (offer B: 100, repay 110, reserve 30) | ✅ | [0xe942…fa07](https://sepolia.basescan.org/tx/0xe942020ac929bbeadfd8abeb503817b6d2f7b029c90713b0ac9380818702fa07) |
| Agent pays the supplier 100 (SDK → Controller) | ✅ | [0xc0ea…100f](https://sepolia.basescan.org/tx/0xc0eaa5a257f28bbe2f3d1c1a9006acbd12ae3c5f3adedc7ff03150f5a3f8100f) |
| Agent pays a new vendor 80 → held for the lender | ⏸ pending | [0xcb0e…2949](https://sepolia.basescan.org/tx/0xcb0e5f5caf8072bed7d53fe37960586ca84a1639f70e71db7d920e6d7a562949) |
| Lender approves that one payment | ✅ 80 sent | [0x8de5…6d64](https://sepolia.basescan.org/tx/0x8de5db62509eec8b919b88e82774e87d3f8b5959c09d39c7c0326a0378fb6d64) |
| A routine 10 to the same vendor | ❌ `RecipientNotAllowed` | [0x1a0c…3c43](https://sepolia.basescan.org/tx/0x1a0c4cf4896ffef18df74fa6489ab9d6f019dc2f6a7a8fe1cfd6ba77eecc3c43) |
| Test customer pays A 200 (fixture) | ✅ | [0xd756…884f](https://sepolia.basescan.org/tx/0xd756df8077488937c993d1ccec47cc5adb885e96b658a0b38a42607d1000884f) |
| Agent repays 110 → loan 3 REPAID | ✅ | [0xa7ae…22d0](https://sepolia.basescan.org/tx/0xa7ae481dd7a080408dd4ff5ba5710dbeddc25514fa04e6f633915e38411822d0) |

The model's choice and its rationale are shown on the dashboard's *agent's choice* page, next to the funded terms:

![The agent's choice on the live dashboard](docs/img/live-agent.png)

**Loan 4 on account A: the sandbox (open for 30 days).** [Funded](https://sepolia.basescan.org/tx/0xe488166df2909572ecbdf3222736be4c2cd32f7a34a5899101ae248de2383d6d) with a reserve that leaves 50 spendable, so the *Try to break it* page can ask the live Controller about your payment. Each try is an `eth_call`; nothing is sent.

![Try to break it: a refused payment, simulated against the live contracts](docs/img/live-sandbox.png)

The dashboard's payments feed decodes each step from its receipt:

![The payments feed on the live dashboard](docs/img/live-payments.png)

## What's in the repo

| Folder | What | Run |
|---|---|---|
| [`contracts/`](contracts/) | Foundry: `Controller`, `CreditFacility`, `RecoverySwitch`, `TestToken`; setup scripts; the Gate 3 runbook | `forge build`, `forge test` (see its README) |
| [`sdk/`](sdk/) | `pay(intent)` and `readLoan(id)`: the only way an agent moves money. Built on `@bloxchain/sdk` | `npm ci && npm test` |
| [`agents/`](agents/) | Underwriter and borrower: offers, selection, payment intents. Deterministic; reports `modelDriven: false` | `npm test` |
| [`monitor/`](monitor/) | Read-only watcher for pending governance and loan state | `npm ci && npm start` |
| [`web/`](web/) | Landing page and the `#live` dashboard. Read-only, straight from the chain | `npm install && npm run dev` |
| [`deployments/`](deployments/) | Addresses, ABIs and evidence: the one place every other part reads from | |

Live scripts need the role keys in `.env` (copy [`.env.example`](.env.example)); reads need none. Node 24+ and Foundry 1.5.1.

**Tests:**
- Contracts: the fork suite runs against the live accounts on a Base Sepolia fork with warped time, so it's **fork evidence, not live**. Last run: `30 tests passed, 0 failed` ([preflight](deployments/evidence/gate2-preflight.md)).
- `sdk/`: 38 unit tests, plus `fork-check.ts` for every payment result on a fork, `verify.ts` (keyless check of the live chain) and `verify-account.ts` (check any account against a profile).
- `agents/`: 10 tests. `monitor/`: 6. `web/`: 11 (the sandbox API).

## Check it yourself

```
npm ci --prefix sdk && node sdk/verify.ts
```

One command, from a clean checkout. It needs no keys and sends nothing: every call is a read against the public Base Sepolia RPC (`BASE_SEPOLIA_RPC_URL`, else `https://sepolia.base.org`). It checks, and prints a `PASS` or `FAIL` for each:

- **`[receipt]`** every hash in [`deployments/base-sepolia.json`](deployments/base-sepolia.json) `txs`, fetched from the chain: chain id, mined status against the recorded outcome (a refused step must have reverted), `from` and `to` against our addresses, and the key events decoded (`LoanOriginated`, `PaymentRelayed`, `Repaid`, `Defaulted`, the account's `TransactionEvent` status).
- **`[live read @block N]`** every loan the facility holds, at one pinned block: state, principal, totalDue, repaid, collected, outstanding, the invariant `collected + repaid <= totalDue`, each account's pUSD balance and broadcaster, and that the accounts are clones of the official `BasicAccount`.
- **`[role read @block N]`** the 26 checks of [`sdk/roles.ts`](sdk/roles.ts) for each account, at the same block.

It exits non-zero if any line fails, and `--json` prints the same report as JSON. The last line of a real run on 6 Dec 2026:

```
185 passed, 0 failed
```

### Check any account

`sdk/verify-account.ts` is the same idea for any Bloxchain `BasicAccount`, ours or yours. You write down the configuration you expect as a small JSON profile (broadcasters, role members, what each role may do, whitelists, allowances, which pending requests are allowed), and it reads the account at one block and prints a ✔ or ✗ per line, then `N passed, M failed`. It exits 1 on any failure, needs no keys and sends nothing.

```
node sdk/verify-account.ts <account> --profile sdk/profiles/financed.json [--rpc <url>] [--block <n>]
```

Ready-made profiles in [`sdk/profiles/`](sdk/profiles): [`financed`](sdk/profiles/financed.json) (an account under an active loan), [`released`](sdk/profiles/released.json) (the controller removed after repayment), [`fully-released`](sdk/profiles/fully-released.json) (nothing of the loan left) and [`wrong-financed`](sdk/profiles/wrong-financed.json), a deliberately wrong one that must be rejected. The profile format is documented at the top of [`verify-account.ts`](sdk/verify-account.ts). Without `--profile` it just prints what it read.

## For AI reviewers

Each claim below links to the code that enforces it, the test that exercises it and the transaction that shows it on Base Sepolia. Links are pinned to commit [`033d2df`](https://github.com/BlackslateLabs/pinky-swear/tree/033d2df911eaa34e7a094abb948c061211c9d9bf). Tests marked *fork* run against the live accounts on a Base Sepolia fork, so they are fork evidence. Transactions are live.

**Fastest check:** `npm ci --prefix sdk && node sdk/verify.ts`. It re-derives every claim from the chain with no keys: each recorded tx's outcome and events, the loan invariants, and 26 role checks per account.

| Claim | Enforced in | Tested in (fork) | On chain |
|---|---|---|---|
| Only the Controller can submit the account's transactions | Bloxchain broadcaster role. The Controller won't fund unless it is the **sole** broadcaster: [Controller.sol:251-253](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L251-L253) | [DirectUnauthorizedTransfers_RefusedByAccount](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L415) | [b03 refused](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313) |
| A routine payment must go to an approved supplier, stay under the cap and keep the reserve | [Controller.sol:126-129](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L126-L129), [Controller.sol:355-358](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L355-L358) | [RoutinePayment_Refusals](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L380), [TamperReplayAndWrongSigner](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L396) | [b05 allowed](https://sepolia.basescan.org/tx/0xfe5f42de20463bce67900e6e4ce3b50810a1f4f50b9e297dc7e4bf3f8ffc2048); refused [b02](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd), [b04](https://sepolia.basescan.org/tx/0xc4003e2fb3892cea541fe50cd2cd287359e8c00dd3cb8888b3f28cc4e2e3bab2), [b06](https://sepolia.basescan.org/tx/0x586eb8cd2d9debaf4b50a959244463f3b00be80b297e9962f5212323c5382f61) |
| A new vendor becomes a held request; only the lender approves or cancels; the reserve is re-checked at execution | Bloxchain time lock + `PINKY_CREDITOR` grants; [Controller.sol:157-183](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L157-L183) | [Sensitive_PendingThenCancelledByLender](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L439), [LenderApproval_ReserveRecheckedAtExecution](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L464), [OnlyLenderSignatureAccepted](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L478) | [b07 held](https://sepolia.basescan.org/tx/0x07d4fbbb05f0c339a69fc2cad4be16863dd1322c3ebae21eeb6d84562eb1ceb8), [b08 cancelled](https://sepolia.basescan.org/tx/0x88a980b6b6439620505a641ea3bf185620639a88971ceacddc4cf62c71f05b1d) |
| Escaping the rules is slow, visible and a default | Owner's 24-hour broadcaster request (Bloxchain); fast path refused at [Controller.sol:206-208](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L206-L208); [markEscape](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/CreditFacility.sol#L210-L216) | [FastReplacementRefused_DirectEarlyReplacementRejected](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L489), [NonGovernanceHandlerRefused](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L510) | [a03 request](https://sepolia.basescan.org/tx/0xe981322cc6e93fee493efccff3623bf6cbc733887933e8a1967b3c380e58bf62), [a04 refused](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35), [a06 default](https://sepolia.basescan.org/tx/0xd34065ea959fabe8529d5a8274f253acdc26ee4ac235c167b5744ea1c01f936a) |
| Recovery is queued *before* funding, is bound to this loan, matures before any escape could, and the borrower can't cancel it | [Controller.sol:255-271](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L255-L271); no role holds cancel: [Gate1.s.sol:124-140](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/script/Gate1.s.sol#L124-L140) | [Gate1 tests](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate1.fork.t.sol#L63-L105), [RecoveryMustMatureBeforeEscapeCouldComplete](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L332) | [queued](https://sepolia.basescan.org/tx/0xe9a013da6cd6f9cdf53500419b4b4893e18a1b6f9597fe693105da575fd44b50) 24 h before loan 1 |
| No role can do more than intended (no ETH sends, no token approvals, no extra grants) | [_checkRoleUnion](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L296-L326), [whitelists + members](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L282-L288) | [Originate_RefusedWithUnrestrictedGrant](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L300), [RefusedWithConflictingPendingGovernance](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L291) | [roles-A.json](deployments/evidence/roles-A.json) at a pinned block |
| On default, the lender collects at most `min(debt, balance, allowance)`, and only with recovery active | [CreditFacility.collect](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/CreditFacility.sol#L221-L253) | [EscapeAttempt…CappedCollection](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L534), [OverdueDefault_CollectionCappedAndDebtReducedOnce](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L586) | refused [a05](https://sepolia.basescan.org/tx/0x4474c2874cb9a916378020f37ac7731b4335bf0ca34ada32aa54bc538e21500e), [a07](https://sepolia.basescan.org/tx/0x942768bb9fea16577f3dafbc642405fe857d72b464b4e8f09d44174fe5224a66) |
| Repay; overpaying is refused; then the rules come off with no wait | [repay](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/CreditFacility.sol#L185-L190); release only when no loan is open: [Controller.sol:206-208](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/src/Controller.sol#L206-L208) | [Repayment_ThenCooperativeRelease](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/test/Gate2.fork.t.sol#L608) | [b11 repaid](https://sepolia.basescan.org/tx/0x7437a586bb47c1cf3eb1fdda21c3e57fc3eb8e996c92138b6cbe723d46acc2f8), [b10 refused](https://sepolia.basescan.org/tx/0x59993a87957e276eb90c7f204533db56e32c3c1835d64b393e4cd533170bb04b), [b13 released](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf) |

**The model never authorizes money:**
- Agents emit a typed `PaymentIntent`. The only path to the chain is the SDK's `pay()` ([index.ts:449](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/sdk/index.ts#L449)), which validates the intent ([index.ts:176](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/sdk/index.ts#L176)).
- The SDK signs with `@bloxchain/sdk`'s `MetaTransactionSigner` ([index.ts:369-370](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/sdk/index.ts#L369-L370)) and relays through the Controller.
- After relaying, it confirms the account's own record COMPLETED: `assertInnerSuccess` and `txIdFromReceipt` ([index.ts:391-392](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/sdk/index.ts#L391-L392)).
- Only a contract revert is reported as a refusal ([isContractRevert](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/sdk/index.ts#L212)). A transport error throws "outcome unknown".
- Loan 3 uses Gemini 3.1 Flash-Lite to choose between eligible offers, with Groq GPT-OSS 20B available if Gemini is unavailable. The model gets fixture amounts and returns an offer ID and a rationale. The runner reads funded terms before it can emit a purchase intent. The historical Loan 2 replay and lowest-fee fallback report `modelDriven: false`. [Selection code](agents/offer-model.mjs) · [Loan 3 decision](agents/evidence/loan3-decision.json) · [Loan 2 replay](agents/evidence/selection.json)

**How the evidence was produced:**
- Every on-chain refusal was first confirmed by `eth_call` with the expected error name, then sent as a real transaction ([gate3.sh refuse()](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/script/gate3.sh#L97-L116)).
- [`record-txs.mjs`](contracts/script/record-txs.mjs) records a hash only after fetching it from the public chain. It refuses localhost, so fork runs can't leak into the evidence.
- The sandbox simulates and never broadcasts ([security notes](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/web/server/handler.ts#L4-L16)).

**Design choices worth noticing:**
- **Recovery points at an immutable [`RecoverySwitch`](contracts/src/RecoverySwitch.sol), not the facility.** A queued request's target is fixed when it's queued, so this lets the facility be redeployed without restarting a 24-hour clock.
- **The facility's token allowance comes from a temporary `approve` grant, removed in the same setup** ([Gate2.s.sol:25-31](https://github.com/BlackslateLabs/pinky-swear/blob/033d2df911eaa34e7a094abb948c061211c9d9bf/contracts/script/Gate2.s.sol#L25-L31)).
- **The Controller is immutable**, with no admin and no upgrade path.
- **Known weaknesses are listed, not hidden:** see [Limits and trust assumptions](#limits-and-trust-assumptions).

## Limits and trust assumptions

What this demo does not claim:

- **Keys are team-held test wallets.** The owner, lender, borrower signer, recovery address and relayers are our own Base Sepolia wallets, and both accounts share them. Nothing here is custody-grade or independent of us.
- **The lender sets the loan terms; the borrower does not sign them.** `CreditFacility.originate` is lender-only. It checks that the account is configured as agreed (Controller as sole broadcaster, signer, recovery request, allowance), but the amount due, reserve, cap and suppliers come from the lender's call. The account's allowance to the facility is unlimited. So "at most the outstanding debt" means at most the debt the lender recorded. The next version fixes this: see the [Roadmap](#roadmap).
- **Default is objective, but nobody is paid to trigger it.** `markOverdue` and `markEscape` are permissionless, and there is no on-chain keeper. Our monitor reports each loan's state and due time and flags pending escape requests, but it is read-only and sends no transactions. Someone has to make the call.
- **The Controller does not check `dueTime`.** After the due date, routine payments still go through until someone calls `markOverdue`. From then on the loan is `DEFAULTED` and routine payments are refused.
- **The routine cap is per payment, not cumulative.** Several payments at or under the cap, each to an approved supplier, can still spend the account down to the cash reserve.
- **The Controller checks the account's configuration on chain, not where it came from.** It confirms sole broadcaster, role members, grants and whitelists, but not that the account is an official factory clone. The dashboard's `isClone` check against `BasicFactory` is a display (the "official clone" pill). The SDK does not check it, and nothing on chain depends on it.
- **After release, the creditor role and the facility's token allowance stay on account B.** That is harmless on its own:
  - `collect` needs a `DEFAULTED` loan *and* an active recovery switch for that loan. A repaid loan never becomes `DEFAULTED`.
  - `originate` needs the Controller as the account's sole broadcaster, and only the lender can call it. After release the Controller is no longer one, so no new loan can start unless the owner puts it back.
- **A meta-tx approval skips the account's time lock.** The Bloxchain account does not delay it, so the Controller refuses owner governance relays while a loan is active or defaulted (`CovenantActive`). The delayed direct paths (swap the broadcaster, transfer ownership) still exist, are visible as pending requests, and count as a default trigger. See [`FEEDBACK.md`](FEEDBACK.md).
- **The money is fake.** pUSD is a test token with no value, and the "customer payments" are self-minted fixtures, not revenue.

## Roadmap

What is live is everything above. What is next is below. Each item says why, how and its status. Nothing here is deployed unless the status says it is in progress.

### Next version: two-party agreement on exact loan terms

**Why.** Today the lender alone sets the terms. `CreditFacility.originate` is [lender-only](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/CreditFacility.sol#L130-L136) and takes principal, amount due, reserve, cap and suppliers from the lender's call. `Controller.checkOriginationReady` [checks configuration, not terms](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L245-L292): it gets none of those numbers, and the recovery request it looks for [encodes only the loan ID](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L260-L262). The borrower never signs the terms.

**How.** The Controller already has the shape we need. For held payments, the borrower files a request on its own account, and the lender approves the stored request. The Controller relays that approval after [reading the stored record, not caller input](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L157-L189). The loan terms would travel the same way: two actors, request then approve, not one side doing both. Funding is then bound to what was approved. Nothing different can be funded.

1. The borrower signer requests the exact loan-term call through its own Bloxchain `BasicAccount`. The request is recorded on the account.
2. The creditor approves that stored request, relayed by the Controller.
3. Origination consumes a single-use commitment. It binds chain id, facility, account, token, lender, principal, amount due, reserve, routine cap, supplier set, borrower signer, maturity, recovery request, nonce and expiry.
4. Any difference in any of those fields reverts before a balance or the debt changes. A used, expired, cancelled or rotated commitment cannot fund anything.

**Tests that would prove it,** as fork tests on identical pre-state:
- the agreed terms (110 due) fund;
- 111 due, or a changed reserve, cap or supplier, reverts before any balance or debt changes;
- replaying a consumed commitment reverts;
- an expired commitment reverts;
- owner rotation or cancellation invalidates it.

**Also in this version.** Key the recovery switch by facility as well as account and loan ID. Today it is [keyed only by account and loan ID](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/RecoverySwitch.sol#L24).

**Status:** designed, not built. It needs a new facility and Controller, so it also needs a redeploy and re-adoption on the accounts.

### Other items

| Item | Why: what happens today | How | Status |
|---|---|---|---|
| Clean exit after settlement | After release, the creditor role and the facility's allowance stay on account B (see [Limits](#limits-and-trust-assumptions)). Neither reaches funds without the owner. | On release, revoke the creditor role and zero the allowance. Zeroing needs the `approve` grant [removed at setup](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/script/Gate2.s.sol#L31) reopened and closed again, so the role checks need a third expected profile. Rehearse on a fork first. | In progress on account B (fork-rehearsed first) |
| Exact allowance | The account approves the facility for [the maximum](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/script/Gate2.s.sol#L159). Origination only [requires it to cover the debt](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/CreditFacility.sol#L143-L144). | Approve only the amount due, and clear it on repayment. | Designed, not built |
| Spending stops at maturity | `relayPayment` [never reads the due time](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L97-L130). Routine payments continue until someone calls [`markOverdue`](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/CreditFacility.sol#L199-L205). | The Controller refuses routine payments and approvals past `dueTime`. Repayments stay open. | Designed, not built |
| Cumulative spending budget (optional) | The routine cap is [per payment](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L127-L128). Many small payments can still spend down to the reserve. | An optional per-loan total, set in the agreed terms and tracked by the Controller. | Designed, not built |
| Held payments bound to a loan and an expiry | `approveSensitive` takes recipient and amount from the stored record and checks the loan state and reserve ([L157-L189](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L157-L189)). The record carries no loan ID or expiry of ours. | Record the loan ID and an expiry when the request is registered, and refuse approval for another loan or after the expiry. | Designed, not built |
| Official-clone check on chain | That the account is an official factory clone is a [dashboard display](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/web/src/chain.ts#L147) and a [`verify.ts` check](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/sdk/verify.ts#L504). `checkOriginationReady` [does not test it](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/Controller.sol#L245-L292). | The Controller asks `BasicFactory.isClone(account)` at origination and refuses otherwise. | Designed, not built |
| Paid keeper for `markOverdue` and `markEscape` | Both are [permissionless but unpaid](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/CreditFacility.sol#L199-L215). Our monitor only reads. | A small fee to whoever makes the call, or a keeper service that does. | Not started |
| Repayment provenance | The "customer payments" are self-minted fixtures. The facility already [refuses a repayment above what is owed](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/contracts/src/CreditFacility.sol#L185-L194). | A buyer pays into escrow, or the receivable is assigned to the facility. The escrow repays the outstanding amount and releases any surplus to the borrower. | Not started |
| Separate keys per role and per account | Owner, lender, signer and recovery are team-held test wallets shared by both accounts. | A distinct key for each role and each account, held by the party it belongs to. | Not started |
| Reusable account-config verifier | [`sdk/roles.ts`](sdk/roles.ts) checks our two accounts against one expected profile. | Take any account and an expected-policy profile, and report pass or fail per check. Ship a deliberately wrong account as a fixture it must reject. | **Built:** `node sdk/verify-account.ts <account> --profile …`, with [profiles](sdk/profiles/) for financed, released and fully released accounts, and a wrong one it rejects |
| Lender console in the browser | The lender's actions (fund, approve or cancel a held payment, collect) are [scripted](contracts/script/gate3.sh) for the demo. The website only reads. | A wallet-connected lender page that builds the same calls, shows pending requests from the chain, and signs with the lender's own wallet. | Not started |
| More lenders and an underwriter agent | One lender and one deterministic [offer generator](https://github.com/BlackslateLabs/pinky-swear/blob/291ccb7d0199116cc22ef82852f5264ba36e864d/agents/README.md#L9-L12), with the model choosing among eligible offers. | Several lenders offering, and an underwriter agent negotiating. Deterministic checks and the Controller still guard every payment. | Not started |
| ENS Connect (optional) | Not built. The core comes first. | An ENS integration, taken up only once the core works end to end. | Optional, not started |

## Built with Bloxchain

We didn't modify `BasicAccount`; everything is built on the latest public packages and official deployments:

- **`@bloxchain/contracts` 2.0.0:** the official `BasicFactory` clones (catalog `createx-v1.1.0`), their time-locked requests, broadcaster role and meta-transactions. Our contracts and Foundry scripts compile against it.
- **`@bloxchain/sdk` 2.0.2:** the agent's payment path ([`sdk/`](sdk/)). It signs the borrower's meta-transaction with `MetaTransactionSigner`, files review requests through `GuardController.executeWithTimeLock`, and reads gated records as the lender with `SecureOwnable` (`readAs`). After each relay it confirms the account's own record COMPLETED with `assertInnerSuccess` / `txIdFromReceipt`, and names refusals with `explainError`.

### Which layer enforces each rule

Most rules are Bloxchain primitives configured on the borrower's own account. Our contracts add only the loan logic: who is a supplier, the cap, the reserve and the debt.

| Rule | Bloxchain `BasicAccount` enforces | Our contracts add |
|---|---|---|
| Only the Controller can move money | Only the broadcaster can submit signed meta-transactions. Anyone else is refused by the account itself ([b03](https://sepolia.basescan.org/tx/0x040580a6aafb61e0fc2f5b4e14fe35831747985170ffe5a26eb7e454a6994313)). | `checkOriginationReady` won't fund a loan unless the Controller is the **sole** broadcaster. |
| The agent can only pay in pUSD | RBAC: `PINKY_OPERATOR` may only sign request-and-approve and request time-locked `transfer`. The guard whitelist pins `transfer` to the pUSD token. | At origination, the Controller reads every role's grants and refuses to fund if any role could do more. For example, a native transfer or a token `approve` would fail it. |
| Approved suppliers, routine cap, cash reserve | | `Controller.relayPayment` checks recipient, cap and reserve before relaying `requestAndApproveExecution` ([b02](https://sepolia.basescan.org/tx/0xa4da2e2cc516a58d211d061d4ca63df1ee4cac16c1db69f3aad69d8590985bbd), [b04](https://sepolia.basescan.org/tx/0xc4003e2fb3892cea541fe50cd2cd287359e8c00dd3cb8888b3f28cc4e2e3bab2), [b06](https://sepolia.basescan.org/tx/0x586eb8cd2d9debaf4b50a959244463f3b00be80b297e9962f5212323c5382f61)). |
| A new vendor needs the lender | A time-locked request (`executeWithTimeLock`). Only `PINKY_CREDITOR` may approve it (meta-tx) or cancel it. | The Controller relays the approval and re-checks the reserve when it executes. |
| Escaping the rules is slow and visible | Swapping the broadcaster is the owner's 24-hour time-locked request. | The Controller refuses the fast meta-tx path while a loan is open (`CovenantActive`, [a04](https://sepolia.basescan.org/tx/0x14fbbbead5765e5e64b7ea7ba3f24e86051e0d044a529c578e91fbe7eb272b35)). The facility counts the pending request as a default (`markEscape`). |
| Recovery is queued before funding | A 24-hour request to `RecoverySwitch.activate(loanId)`, queued before any money moves. The guard whitelist pins `activate` to the switch, and no role may cancel it. | `collect` needs a defaulted loan **and** an active switch, and pulls at most `min(debt, balance, allowance)`. |
| Repay, and the rules come off | Owner and broadcaster swap the broadcaster by meta-tx, with no wait. | The Controller relays that only once no loan is open ([b13](https://sepolia.basescan.org/tx/0x8b6225612b9a8842b6d0f62557cc51354f4d5076e3f47a8948a273c6d7b5b7cf)). |

What we learned building on it, including where it surprised us: [`FEEDBACK.md`](FEEDBACK.md).

Team: Suparno ([letsbecool9792](https://github.com/letsbecool9792)) and Priyanshu ([Kai-972](https://github.com/Kai-972)). ETHGlobal Agentic Markets, December 2026.
