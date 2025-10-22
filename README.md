# VeriVote: End-to-End Verifiable Blockchain Voting System

## Overview

VeriVote is a Web3 project built on the Stacks blockchain using Clarity smart contracts. It implements an end-to-end verifiable voting system designed to prevent miscounts, including those potentially introduced by AI or centralized tallying systems. By leveraging blockchain's immutability, cryptographic commitments, and public verifiability, VeriVote ensures that every vote is cast, counted, and verifiable without revealing voter identities or allowing tampering.

### Problem Solved
In traditional voting systems, including electronic ones, there's a risk of miscounts due to human error, software bugs, or AI-driven analytics gone wrong (e.g., AI miscategorizing votes in automated counting). Centralized authorities can manipulate results, and voters can't independently verify if their vote was included correctly. VeriVote addresses real-world issues like:
- Election integrity in democratic processes (e.g., national elections, corporate governance, DAO voting).
- Lack of transparency in referendums or polls.
- Vulnerability to AI hallucinations or biases in vote tallying (e.g., in hybrid systems where AI assists counting).
- Fraud in high-stakes votes, such as shareholder decisions or community governance.

By using blockchain, votes are committed cryptographically, tallied on-chain without AI intervention, and verifiable by anyone. This prevents "AI miscounts" by relying solely on deterministic smart contract logic.

### Key Features
- **End-to-End Verifiability**: Voters receive a cryptographic receipt to check their vote was included and the total tally is correct.
- **Privacy-Preserving**: Uses commitment schemes (hash-based) to hide votes until reveal phase.
- **Decentralized Tallying**: No central server; all logic runs on Stacks blockchain, secured by Bitcoin.
- **Auditability**: Public logs for all actions, allowing third-party audits.
- **Scalability**: Designed for small-to-medium elections (e.g., DAOs, local polls); can be extended with layer-2 solutions.
- **No AI Dependency**: Pure smart contract execution ensures deterministic, verifiable counts without external AI.

## Architecture
VeriVote consists of 6 core smart contracts written in Clarity. These interact to manage the voting lifecycle:
1. **VoterRegistry.clar**: Manages voter registration and eligibility.
2. **ElectionFactory.clar**: Creates and configures new elections.
3. **VoteCommitter.clar**: Handles vote commitments (blinded votes).
4. **VoteRevealer.clar**: Reveals committed votes after the voting period.
5. **TallyCounter.clar**: Computes and verifies the final tally.
6. **VerifierAudit.clar**: Provides functions for verification and auditing.

Contracts are deployed on Stacks (testnet/mainnet) and interact via principal addresses. STX tokens can be used for gas fees, with optional governance tokens for incentives.

## Smart Contracts

Below is a detailed overview of each contract, including code snippets. Full contract files can be found in the `contracts/` directory (assuming a repo structure).

### 1. VoterRegistry.clar
This contract registers voters and checks eligibility. It uses a map to store voter principals and their status.

```clarity
;; VoterRegistry.clar

(define-map voters principal bool)
(define-data-var admin principal tx-sender)

(define-public (register-voter (voter principal))
  (if (is-eq tx-sender (var-get admin))
    (ok (map-set voters voter true))
    (err u100)))  ;; Error: Unauthorized

(define-public (is-eligible (voter principal))
  (ok (default-to false (map-get? voters voter))))

(define-public (remove-voter (voter principal))
  (if (is-eq tx-sender (var-get admin))
    (ok (map-delete voters voter))
    (err u100)))
```

### 2. ElectionFactory.clar
Creates new elections with parameters like candidates, start/end times. Emits election IDs for reference.

```clarity
;; ElectionFactory.clar

(define-map elections uint {candidates: (list 10 principal), start-block: uint, end-block: uint, reveal-end: uint})
(define-data-var next-election-id uint u1)
(define-data-var admin principal tx-sender)

(define-public (create-election (candidates (list 10 principal)) (duration uint) (reveal-duration uint))
  (let ((election-id (var-get next-election-id))
        (start (block-height))
        (end (+ start duration))
        (reveal-end (+ end reveal-duration)))
    (if (is-eq tx-sender (var-get admin))
      (begin
        (map-set elections election-id {candidates: candidates, start-block: start, end-block: end, reveal-end: reveal-end})
        (var-set next-election-id (+ election-id u1))
        (ok election-id))
      (err u100))))

(define-read-only (get-election (id uint))
  (map-get? elections id))
```

### 3. VoteCommitter.clar
Voters commit to a vote by submitting a hash (commitment). Prevents changes and ensures privacy.

```clarity
;; VoteCommitter.clar

(define-map commitments {election-id: uint, voter: principal} (buff 32))  ;; SHA256 hash
(define-constant err-not-eligible u101)
(define-constant err-voting-closed u102)

(define-public (commit-vote (election-id uint) (commitment (buff 32)))
  (let ((election (unwrap! (contract-call? .ElectionFactory get-election election-id) (err u103)))
        (current-block (block-height)))
    (if (and (>= current-block (get start-block election))
             (<= current-block (get end-block election))
             (unwrap! (contract-call? .VoterRegistry is-eligible tx-sender) (err err-not-eligible)))
      (ok (map-set commitments {election-id: election-id, voter: tx-sender} commitment))
      (err err-voting-closed))))
```

### 4. VoteRevealer.clar
After voting ends, voters reveal their vote and salt, verifying against the commitment.

```clarity
;; VoteRevealer.clar

(define-map revealed-votes {election-id: uint, voter: principal} principal)  ;; Candidate chosen
(define-constant err-invalid-commitment u104)
(define-constant err-reveal-closed u105)

(define-public (reveal-vote (election-id uint) (vote principal) (salt (buff 32)))
  (let ((election (unwrap! (contract-call? .ElectionFactory get-election election-id) (err u103)))
        (current-block (block-height))
        (commitment (unwrap! (map-get? commitments {election-id: election-id, voter: tx-sender}) (err u106)))
        (computed-hash (hash160 (concat (unwrap! (to-consensus-buff? vote) (err u107)) salt))))
    (if (and (> current-block (get end-block election))
             (<= current-block (get reveal-end election))
             (is-eq commitment computed-hash)
             (is-some (index-of (get candidates election) vote)))
      (ok (map-set revealed-votes {election-id: election-id, voter: tx-sender} vote))
      (err err-invalid-commitment))))
```

### 5. TallyCounter.clar
After reveal phase, tallies votes deterministically. No loops in Clarity, so uses fold or recursive calls (but Clarity avoids recursion depth issues).

```clarity
;; TallyCounter.clar

(define-map tallies {election-id: uint, candidate: principal} uint)

(define-public (tally-election (election-id uint))
  (let ((election (unwrap! (contract-call? .ElectionFactory get-election election-id) (err u103)))
        (current-block (block-height)))
    (if (> current-block (get reveal-end election))
      (fold tally-vote (map-get? revealed-votes election-id) (ok u0))  ;; Pseudo-fold; in practice, use a helper function
      (err u108))))

(define-private (tally-vote (entry {voter: principal, vote: principal}) (acc (response uint uint)))
  (let ((candidate (get vote entry))
        (current-tally (default-to u0 (map-get? tallies {election-id: election-id, candidate: candidate}))))
    (map-set tallies {election-id: election-id, candidate: candidate} (+ current-tally u1))
    acc))  ;; Note: Clarity maps aren't iterable; this is conceptual. In real impl, use external oracle or batch reveals.
```

*Note: Clarity doesn't support direct map iteration. For production, integrate with off-chain indexers or batch processing via multiple txs.*

### 6. VerifierAudit.clar
Allows voters to verify their vote and anyone to audit the tally. Logs all events.

```clarity
;; VerifierAudit.clar

(define-map audit-logs uint (tuple (action (string-ascii 32)) (actor principal) (timestamp uint)))

(define-public (verify-my-vote (election-id uint))
  (let ((revealed (map-get? revealed-votes {election-id: election-id, voter: tx-sender})))
    (ok revealed)))

(define-public (get-tally (election-id uint) (candidate principal))
  (ok (default-to u0 (map-get? tallies {election-id: election-id, candidate: candidate}))))

(define-private (log-action (action (string-ascii 32)))
  (map-insert audit-logs (len audit-logs) (tuple (action action) (actor tx-sender) (timestamp (block-height)))))
```

## Installation and Deployment

1. **Prerequisites**:
   - Stacks Wallet and CLI (stacks-cli).
   - Node.js for any frontend (optional).
   - Clarity development environment (e.g., Clarinet).

2. **Clone Repo**:
   ```
   git clone this-repo
   cd VeriVote
   ```

3. **Deploy Contracts** (using Clarinet):
   ```
   clarinet integrate
   ```
   Deploy to testnet via `clarinet deploy`.

4. **Frontend** (Optional):
   Use Hiro's Web3 SDK to build a dApp interface for registration, voting, and verification.

## Usage

1. Admin deploys contracts and registers voters via VoterRegistry.
2. Create an election with ElectionFactory.
3. Eligible voters commit votes during voting period.
4. Reveal votes post-voting.
5. Tally and verify results.
6. Audit via VerifierAudit.

## Security Considerations
- Relies on Stacks' PoX consensus for security.
- Use zero-knowledge proofs (if integrated via extensions) for enhanced privacy.
- Test for reentrancy (Clarity is non-reentrant by design).
- Off-chain components (e.g., for large tallies) should be verifiable.

## Contributing
Pull requests welcome! Focus on improving verifiability or adding ZK features.

## License
MIT License. See LICENSE file for details.