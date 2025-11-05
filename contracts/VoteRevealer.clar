(define-constant ERR-INVALID-ELECTION u200)
(define-constant ERR-NOT-ELIGIBLE u201)
(define-constant ERR-REVEAL-PERIOD u202)
(define-constant ERR-INVALID-COMMITMENT u203)
(define-constant ERR-DUPLICATE-REVEAL u204)
(define-constant ERR-INVALID-VOTE u205)
(define-constant ERR-INVALID-SALT u206)
(define-constant ERR-REVEAL-EXPIRED u207)
(define-constant ERR-CHALLENGE-PERIOD u208)
(define-constant ERR-INVALID-CHALLENGE u209)
(define-constant ERR-CHALLENGE-ALREADY u210)
(define-constant ERR-NOT-REVEALED u211)
(define-constant ERR-CHALLENGE-FEE u212)
(define-constant ERR-RESOLVE-UNAUTHORIZED u213)
(define-constant ERR-INVALID-WITHDRAW u214)
(define-constant ERR-ALREADY-CHALLENGED u215)
(define-constant ERR-VOTE-NOT-VALID u216)

(define-data-var reveal-fee uint u100)
(define-data-var challenge-fee uint u500)
(define-data-var challenge-period uint u100)
(define-data-var admin principal tx-sender)
(define-data-var next-challenge-id uint u0)

(define-map revealed-votes
  {election-id: uint, voter: principal}
  {vote: principal, salt: (buff 32), timestamp: uint, verified: bool}
)

(define-map commitments
  {election-id: uint, voter: principal}
  (buff 20)
)

(define-map challenges
  uint
  {
    election-id: uint,
    challenger: principal,
    voter: principal,
    challenge-timestamp: uint,
    resolved: bool,
    resolution: bool
  }
)

(define-map challenge-fees
  uint
  principal
)

(define-map election-config
  uint
  {
    candidates: (list 20 principal),
    start-block: uint,
    end-block: uint,
    reveal-end: uint,
    challenge-end: uint
  }
)

(define-read-only (get-revealed-vote (election-id uint) (voter principal))
  (map-get? revealed-votes {election-id: election-id, voter: voter})
)

(define-read-only (get-commitment (election-id uint) (voter principal))
  (map-get? commitments {election-id: election-id, voter: voter})
)

(define-read-only (get-challenge (challenge-id uint))
  (map-get? challenges challenge-id)
)

(define-read-only (get-election-config (election-id uint))
  (map-get? election-config election-id)
)

(define-read-only (is-vote-verified (election-id uint) (voter principal))
  (match (get-revealed-vote election-id voter)
    vote-data (get verified vote-data)
    false
  )
)

(define-read-only (compute-commitment (vote principal) (salt (buff 32)))
  (hash160 (concat (unwrap-panic (to-consensus-buff? vote)) salt))
)

(define-private (validate-election-active (election-id uint))
  (let ((config (unwrap! (get-election-config election-id) (err ERR-INVALID-ELECTION))))
    (ok config)
  )
)

(define-private (validate-reveal-period (config {start-block: uint, end-block: uint, reveal-end: uint}))
  (let ((current (block-height)))
    (if (and (> current (get end-block config))
             (<= current (get reveal-end config)))
      (ok true)
      (err ERR-REVEAL-PERIOD)
    )
  )
)

(define-private (validate-vote-in-candidates (vote principal) (candidates (list 20 principal)))
  (if (is-some (index-of candidates vote))
    (ok true)
    (err ERR-INVALID-VOTE)
  )
)

(define-private (validate-salt (salt (buff 32)))
  (if (> (len salt) u0)
    (ok true)
    (err ERR-INVALID-SALT)
  )
)

(define-private (validate-challenge-period (config {reveal-end: uint, challenge-end: uint}))
  (let ((current (block-height)))
    (if (<= current (get challenge-end config))
      (ok true)
      (err ERR-CHALLENGE-PERIOD)
    )
  )
)

(define-private (validate-fee-paid (fee uint))
  (if (>= (stx-get-balance tx-sender) fee)
    (ok true)
    (err ERR-CHALLENGE-FEE)
  )
)

(define-public (set-admin (new-admin principal))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (var-set admin new-admin)
    (ok true)
  )
)

(define-public (set-reveal-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (var-set reveal-fee new-fee)
    (ok true)
  )
)

(define-public (set-challenge-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (var-set challenge-fee new-fee)
    (ok true)
  )
)

(define-public (set-challenge-period (new-period uint))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (var-set challenge-period new-period)
    (ok true)
  )
)

(define-public (init-election-config
  (election-id uint)
  (candidates (list 20 principal))
  (start-block uint)
  (end-block uint)
  (reveal-end uint)
)
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (asserts! (> (len candidates) u0) (err ERR-INVALID-ELECTION))
    (asserts! (> end-block start-block) (err ERR-INVALID-ELECTION))
    (asserts! (> reveal-end end-block) (err ERR-INVALID-ELECTION))
    (let ((challenge-end (+ reveal-end (var-get challenge-period))))
      (map-set election-config election-id
        {
          candidates: candidates,
          start-block: start-block,
          end-block: end-block,
          reveal-end: reveal-end,
          challenge-end: challenge-end
        }
      )
      (ok true)
    )
  )
)

(define-public (commit-vote (election-id uint) (commitment (buff 20)))
  (begin
    (try! (validate-election-active election-id))
    (asserts! (is-none (get-commitment election-id tx-sender)) (err ERR-DUPLICATE-REVEAL))
    (map-set commitments {election-id: election-id, voter: tx-sender} commitment)
    (ok true)
  )
)

(define-public (reveal-vote (election-id uint) (vote principal) (salt (buff 32)))
  (let (
    (config (try! (validate-election-active election-id)))
    (reveal-ok (try! (validate-reveal-period config)))
    (commitment (unwrap! (get-commitment election-id tx-sender) (err ERR-NOT-REVEALED)))
    (computed (compute-commitment vote salt))
    (vote-ok (try! (validate-vote-in-candidates vote (get candidates config))))
    (salt-ok (try! (validate-salt salt)))
  )
    (asserts! (is-eq commitment computed) (err ERR-INVALID-COMMITMENT))
    (map-set revealed-votes {election-id: election-id, voter: tx-sender}
      {
        vote: vote,
        salt: salt,
        timestamp: block-height,
        verified: true
      }
    )
    (ok true)
  )
)

(define-public (challenge-vote (election-id uint) (voter principal))
  (let (
    (config (try! (validate-election-active election-id)))
    (challenge-ok (try! (validate-challenge-period config)))
    (revealed (get-revealed-vote election-id voter))
    (next-id (var-get next-challenge-id))
  )
    (asserts! (is-some revealed) (err ERR-NOT-REVEALED))
    (asserts! (not (get verified (unwrap-panic revealed))) (err ERR-VOTE-NOT-VALID))
    (asserts! (is-none (map-get? challenges next-id)) (err ERR-CHALLENGE-ALREADY))
    (try! (validate-fee-paid (var-get challenge-fee)))
    (as-contract (contract-call? .stx-token transfer (var-get challenge-fee) tx-sender (as-contract tx-sender)))
    (map-set challenges next-id
      {
        election-id: election-id,
        challenger: tx-sender,
        voter: voter,
        challenge-timestamp: block-height,
        resolved: false,
        resolution: false
      }
    )
    (map-set challenge-fees next-id tx-sender)
    (var-set next-challenge-id (+ next-id u1))
    (ok next-id)
  )
)

(define-public (resolve-challenge (challenge-id uint) (valid bool))
  (let (
    (challenge (unwrap! (get-challenge challenge-id) (err ERR-INVALID-CHALLENGE)))
    (fee-payer (unwrap! (map-get? challenge-fees challenge-id) (err ERR-INVALID-CHALLENGE)))
  )
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (asserts! (not (get resolved challenge)) (err ERR-ALREADY-CHALLENGED))
    (map-set challenges challenge-id
      {
        election-id: (get election-id challenge),
        challenger: (get challenger challenge),
        voter: (get voter challenge),
        challenge-timestamp: (get challenge-timestamp challenge),
        resolved: true,
        resolution: valid
      }
    )
    (if valid
      (begin
        (map-set revealed-votes {election-id: (get election-id challenge), voter: (get voter challenge)}
          (merge (get-revealed-vote (get election-id challenge) (get voter challenge))
            {verified: true}
          )
        )
        (as-contract (contract-call? .stx-token transfer (var-get challenge-fee) (as-contract tx-sender) fee-payer))
      )
      (begin
        (map-delete revealed-votes {election-id: (get election-id challenge), voter: (get voter challenge)})
        (as-contract (contract-call? .stx-token transfer (* (var-get challenge-fee) u2) (as-contract tx-sender) (get challenger challenge)))
      )
    )
    (ok true)
  )
)

(define-public (withdraw-challenge-fee (challenge-id uint))
  (let (
    (challenge (unwrap! (get-challenge challenge-id) (err ERR-INVALID-CHALLENGE)))
  )
    (asserts! (is-eq tx-sender (get challenger challenge)) (err ERR-INVALID-WITHDRAW))
    (asserts! (get resolved challenge) (err ERR-CHALLENGE-PERIOD))
    (if (get resolution challenge)
      (as-contract (contract-call? .stx-token transfer (var-get challenge-fee) (as-contract tx-sender) tx-sender))
      (err ERR-INVALID-WITHDRAW)
    )
    (ok true)
  )
)

(define-public (batch-verify-votes (election-id uint) (voters (list 10 principal)))
  (begin
    (asserts! (is-eq tx-sender (var-get admin)) (err ERR-RESOLVE-UNAUTHORIZED))
    (fold verify-single-vote voters (ok u0))
  )
)

(define-private (verify-single-vote (voter principal) (acc (response uint uint)))
  (let (
    (revealed (get-revealed-vote election-id voter))
    (commitment (get-commitment election-id voter))
  )
    (match revealed
      r
        (if (and (is-some commitment)
                 (is-eq (compute-commitment (get vote r) (get salt r)) (unwrap-panic commitment)))
          (begin
            (map-set revealed-votes {election-id: election-id, voter: voter}
              (merge r {verified: true})
            )
            acc
          )
          (err ERR-INVALID-COMMITMENT)
        )
      acc
    )
  )
)