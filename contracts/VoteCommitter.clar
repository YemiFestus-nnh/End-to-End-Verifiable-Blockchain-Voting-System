(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-NOT-ELIGIBLE u101)
(define-constant ERR-VOTING-CLOSED u102)
(define-constant ERR-INVALID-ELECTION u103)
(define-constant ERR-INVALID-COMMITMENT u104)
(define-constant ERR-ALREADY-COMMITTED u105)
(define-constant ERR-INVALID-TIMESTAMP u106)
(define-constant ERR-INVALID-HASH u107)
(define-constant ERR-ELECTION-ENDED u108)
(define-constant ERR-COMMITMENT-EXISTS u109)

(define-data-var admin principal tx-sender)
(define-data-var commitment-fee uint u100)
(define-data-var max-elections uint u1000)
(define-data-var active-election-count uint u0)

(define-map commitments 
  { election-id: uint, voter: principal } 
  { commitment: (buff 32), timestamp: uint, fee-paid: uint })

(define-map commitment-count 
  uint 
  uint)

(define-read-only (get-commitment (election-id uint) (voter principal))
  (map-get? commitments { election-id: election-id, voter: voter }))

(define-read-only (get-commitment-count (election-id uint))
  (default-to u0 (map-get? commitment-count election-id)))

(define-read-only (get-admin)
  (var-get admin))

(define-read-only (get-commitment-fee)
  (var-get commitment-fee))

(define-read-only (get-max-elections)
  (var-get max-elections))

(define-read-only (get-active-election-count)
  (var-get active-election-count))

(define-private (validate-election-id (election-id uint))
  (let ((election (contract-call? .ElectionFactory get-election election-id)))
    (match election
      some-value (ok true)
      (err ERR-INVALID-ELECTION))))

(define-private (validate-voter-eligibility (voter principal))
  (contract-call? .VoterRegistry is-eligible voter))

(define-private (validate-voting-period (election-id uint) (current-block uint))
  (let ((election (unwrap! (contract-call? .ElectionFactory get-election election-id) (err ERR-INVALID-ELECTION))))
    (if (and (>= current-block (get start-block election))
             (<= current-block (get end-block election)))
      (ok true)
      (err ERR-VOTING-CLOSED))))

(define-private (validate-commitment-hash (commitment (buff 32)))
  (if (is-eq (len commitment) u32)
    (ok true)
    (err ERR-INVALID-HASH)))

(define-private (validate-timestamp (ts uint))
  (if (>= ts block-height)
    (ok true)
    (err ERR-INVALID-TIMESTAMP)))

(define-public (set-commitment-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (var-set commitment-fee new-fee)
    (ok true)))

(define-public (set-max-elections (new-max uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> new-max u0) (err ERR-INVALID-UPDATE-PARAM))
    (var-set max-elections new-max)
    (ok true)))

(define-public (increment-election-count)
  (begin
    (asserts! (is-eq tx-sender (contract-caller)) (err ERR-NOT-AUTHORIZED))
    (asserts! (< (var-get active-election-count) (var-get max-elections)) (err ERR-MAX-GROUPS-EXCEEDED))
    (var-set active-election-count (+ (var-get active-election-count) u1))
    (ok true)))

(define-public (decrement-election-count)
  (begin
    (asserts! (is-eq tx-sender (contract-caller)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> (var-get active-election-count) u0) (err ERR-INVALID-UPDATE-PARAM))
    (var-set active-election-count (- (var-get active-election-count) u1))
    (ok true)))

(define-public (commit-vote (election-id uint) (commitment (buff 32)))
  (let
    (
      (current-block block-height)
      (voter tx-sender)
      (commitment-key { election-id: election-id, voter: voter })
      (current-count (get-commitment-count election-id))
    )
    (try! (validate-election-id election-id))
    (try! (validate-voter-eligibility voter))
    (try! (validate-voting-period election-id current-block))
    (try! (validate-commitment-hash commitment))
    (try! (validate-timestamp current-block))
    (asserts! (is-none (map-get? commitments commitment-key)) (err ERR-COMMITMENT-EXISTS))
    (try! (stx-transfer? (var-get commitment-fee) tx-sender (var-get admin)))
    (map-set commitments
      commitment-key
      { commitment: commitment, timestamp: current-block, fee-paid: (var-get commitment-fee) })
    (map-set commitment-count election-id (+ current-count u1))
    (print { event: "vote-committed", election-id: election-id, voter: voter, timestamp: current-block })
    (ok true)))

(define-public (refund-commitment-fee (election-id uint) (voter principal))
  (let
    (
      (commitment-key { election-id: election-id, voter: voter })
      (commitment (unwrap! (map-get? commitments commitment-key) (err ERR-INVALID-COMMITMENT)))
      (fee-paid (get fee-paid commitment))
      (election (unwrap! (contract-call? .ElectionFactory get-election election-id) (err ERR-INVALID-ELECTION)))
      (current-block block-height)
    )
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> current-block (get end-block election)) (err ERR-VOTING-CLOSED))
    (try! (as-contract (stx-transfer? fee-paid (as-contract tx-sender) voter)))
    (map-delete commitments commitment-key)
    (map-set commitment-count election-id (- (get-commitment-count election-id) u1))
    (print { event: "fee-refunded", election-id: election-id, voter: voter, amount: fee-paid })
    (ok true)))

(define-read-only (has-committed (election-id uint) (voter principal))
  (ok (is-some (map-get? commitments { election-id: election-id, voter: voter }))))