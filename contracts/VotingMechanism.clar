(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-ALREADY-VOTED u101)
(define-constant ERR-NO-TOKENS u102)
(define-constant ERR-PROPOSAL-INACTIVE u103)
(define-constant ERR-PROPOSAL-NOT-FOUND u104)
(define-constant ERR-INVALID-THRESHOLD u105)
(define-constant ERR-VOTING-ENDED u106)
(define-constant ERR-VOTING-NOT-STARTED u107)
(define-constant ERR-INVALID-VOTE-WEIGHT u108)
(define-constant ERR-QUADRATIC-VOTING-FAIL u109)
(define-constant ERR-PROPOSAL-EXECUTED u110)
(define-constant ERR-INSUFFICIENT-QUORUM u111)
(define-constant ERR-VOTE-WEIGHT-ZERO u112)
(define-constant ERR-VOTING-PERIOD-ZERO u113)
(define-constant ERR-PROPOSAL-TYPE-INVALID u114)

(define-data-var next-proposal-id uint u1)
(define-data-var governance-token-contract principal 'SP000000000000000000002Q6VF78.governance-token)
(define-data-var default-voting-period uint u1440)
(define-data-var default-quorum-threshold uint u51)
(define-data-var quadratic-voting-enabled bool false)

(define-map proposals
  uint
  {
    proposer: principal,
    title: (string-ascii 100),
    description: (string-utf8 1000),
    proposal-type: (string-ascii 20),
    start-block: uint,
    end-block: uint,
    votes-for: uint,
    votes-against: uint,
    executed: bool,
    quorum-reached: bool
  }
)

(define-map votes
  { proposal-id: uint, voter: principal }
  { weight: uint, in-favor: bool }
)

(define-map voter-power
  principal
  uint
)

(define-read-only (get-proposal (id uint))
  (map-get? proposals id)
)

(define-read-only (get-vote (proposal-id uint) (voter principal))
  (map-get? votes { proposal-id: proposal-id, voter: voter })
)

(define-read-only (get-voter-power (voter principal))
  (default-to u0 (map-get? voter-power voter))
)

(define-read-only (is-voting-active (id uint))
  (match (map-get? proposals id)
    proposal
      (and
        (>= block-height (get start-block proposal))
        (<= block-height (get end-block proposal))
        (not (get executed proposal))
      )
    false
  )
)

(define-read-only (calculate-quadratic-cost (votes uint))
  (let ((sqrt-votes (try! (contract-call? .math sqrt votes))))
    (* sqrt-votes sqrt-votes)
  )
)

(define-private (validate-proposal-type (ptype (string-ascii 20)))
  (or
    (is-eq ptype "funding")
    (is-eq ptype "governance")
    (is-eq ptype "emergency")
  )
)

(define-public (create-proposal
  (title (string-ascii 100))
  (description (string-utf8 1000))
  (proposal-type (string-ascii 20))
  (duration uint)
 )
  (let (
    (id (var-get next-proposal-id))
    (start (+ block-height u1))
    (end (+ start (if (> duration u0) duration (var-get default-voting-period))))
  )
    (asserts! (validate-proposal-type proposal-type) (err ERR-PROPOSAL-TYPE-INVALID))
    (asserts! (> (len title) u0) (err ERR-INVALID-UPDATE-PARAM))
    (asserts! (> duration u0) (err ERR-VOTING-PERIOD-ZERO))
    (map-set proposals id
      {
        proposer: tx-sender,
        title: title,
        description: description,
        proposal-type: proposal-type,
        start-block: start,
        end-block: end,
        votes-for: u0,
        votes-against: u0,
        executed: false,
        quorum-reached: false
      }
    )
    (var-set next-proposal-id (+ id u1))
    (print { event: "proposal-created", id: id, proposer: tx-sender })
    (ok id)
  )
)

(define-public (vote-with-tokens
  (proposal-id uint)
  (in-favor bool)
  (token-weight uint)
 )
  (let (
    (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
    (balance (try! (contract-call? (var-get governance-token-contract) get-balance tx-sender)))
    (current-vote (map-get? votes { proposal-id: proposal-id, voter: tx-sender }))
  )
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-EXECUTED))
    (asserts! (>= block-height (get start-block proposal)) (err ERR-VOTING-NOT-STARTED))
    (asserts! (<= block-height (get end-block proposal)) (err ERR-VOTING-ENDED))
    (asserts! (is-none current-vote) (err ERR-ALREADY-VOTED))
    (asserts! (>= balance token-weight) (err ERR-INVALID-VOTE-WEIGHT))
    (asserts! (> token-weight u0) (err ERR-VOTE-WEIGHT-ZERO))
    (map-set votes
      { proposal-id: proposal-id, voter: tx-sender }
      { weight: token-weight, in-favor: in-favor }
    )
    (map-set proposals proposal-id
      (if in-favor
        (merge proposal { votes-for: (+ (get votes-for proposal) token-weight) })
        (merge proposal { votes-against: (+ (get votes-against proposal) token-weight) })
      )
    )
    (ok true)
  )
)

(define-public (vote-quadratic
  (proposal-id uint)
  (in-favor bool)
  (votes uint)
 )
  (let (
    (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
    (cost (try! (calculate-quadratic-cost votes)))
    (balance (try! (contract-call? (var-get governance-token-contract) get-balance tx-sender)))
  )
    (asserts! (var-get quadratic-voting-enabled) (err ERR-NOT-AUTHORIZED))
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-EXECUTED))
    (asserts! (>= block-height (get start-block proposal)) (err ERR-VOTING-NOT-STARTED))
    (asserts! (<= block-height (get end-block proposal)) (err ERR-VOTING-ENDED))
    (asserts! (is-none (map-get? votes { proposal-id: proposal-id, voter: tx-sender })) (err ERR-ALREADY-VOTED))
    (asserts! (>= balance cost) (err ERR-INVALID-VOTE-WEIGHT))
    (asserts! (> votes u0) (err ERR-VOTE-WEIGHT-ZERO))
    (map-set votes
      { proposal-id: proposal-id, voter: tx-sender }
      { weight: votes, in-favor: in-favor }
    )
    (map-set proposals proposal-id
      (if in-favor
        (merge proposal { votes-for: (+ (get votes-for proposal) votes) })
        (merge proposal { votes-against: (+ (get votes-against proposal) votes) })
      )
    )
    (ok true)
  )
)

(define-public (end-voting-early (proposal-id uint))
  (let ((proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND))))
    (asserts! (is-eq tx-sender (get proposer proposal)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> block-height (get start-block proposal)) (err ERR-VOTING-NOT-STARTED))
    (map-set proposals proposal-id
      (merge proposal { end-block: block-height })
    )
    (ok true)
  )
)

(define-public (execute-proposal (proposal-id uint))
  (let (
    (proposal (unwrap! (map-get? proposals proposal-id) (err ERR-PROPOSAL-NOT-FOUND)))
    (total-votes (+ (get votes-for proposal) (get votes-against proposal)))
    (quorum-needed (/ (* total-votes (var-get default-quorum-threshold)) u100))
  )
    (asserts! (> block-height (get end-block proposal)) (err ERR-VOTING-NOT-STARTED))
    (asserts! (not (get executed proposal)) (err ERR-PROPOSAL-EXECUTED))
    (asserts! (>= (get votes-for proposal) quorum-needed) (err ERR-INSUFFICIENT-QUORUM))
    (asserts! (> (get votes-for proposal) (get votes-against proposal)) (err ERR-INSUFFICIENT-VOTES))
    (map-set proposals proposal-id
      (merge proposal { executed: true, quorum-reached: true })
    )
    (print { event: "proposal-executed", id: proposal-id })
    (ok true)
  )
)

(define-public (set-governance-token (token-contract principal))
  (begin
    (asserts! (is-eq tx-sender (as-contract tx-sender)) (err ERR-NOT-AUTHORIZED))
    (var-set governance-token-contract token-contract)
    (ok true)
  )
)

(define-public (set-default-voting-period (period uint))
  (begin
    (asserts! (is-eq tx-sender (as-contract tx-sender)) (err ERR-NOT-AUTHORIZED))
    (asserts! (> period u0) (err ERR-VOTING-PERIOD-ZERO))
    (var-set default-voting-period period)
    (ok true)
  )
)

(define-public (set-quorum-threshold (threshold uint))
  (begin
    (asserts! (is-eq tx-sender (as-contract tx-sender)) (err ERR-NOT-AUTHORIZED))
    (asserts! (and (> threshold u0) (<= threshold u100)) (err ERR-INVALID-THRESHOLD))
    (var-set default-quorum-threshold threshold)
    (ok true)
  )
)

(define-public (toggle-quadratic-voting)
  (begin
    (asserts! (is-eq tx-sender (as-contract tx-sender)) (err ERR-NOT-AUTHORIZED))
    (var-set quadratic-voting-enabled (not (var-get quadratic-voting-enabled)))
    (ok (var-get quadratic-voting-enabled))
  )
)

(define-public (update-voter-power (voter principal) (power uint))
  (begin
    (asserts! (is-eq tx-sender (as-contract tx-sender)) (err ERR-NOT-AUTHORIZED))
    (map-set voter-power voter power)
    (ok true)
  )
)