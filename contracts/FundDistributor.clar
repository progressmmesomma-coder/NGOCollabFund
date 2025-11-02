(define-constant ERR-NOT-AUTHORIZED u600)
(define-constant ERR-PROPOSAL-NOT-FOUND u601)
(define-constant ERR-PROPOSAL-INACTIVE u602)
(define-constant ERR-INSUFFICIENT-VOTES u603)
(define-constant ERR-DISTRIBUTION-FAILED u604)
(define-constant ERR-INVALID-AMOUNT u605)
(define-constant ERR-INVALID-RECIPIENT u606)
(define-constant ERR-POOL-CONTRACT-ERROR u607)
(define-constant ERR-PROPOSAL-CONTRACT-ERROR u608)
(define-constant ERR-ALREADY-DISTRIBUTED u609)
(define-constant ERR-EMERGENCY-STOP u610)
(define-constant ERR-INVALID-TIMESTAMP u611)
(define-constant ERR-INSUFFICIENT-POOL u612)
(define-constant ERR-REENTRANCY-GUARD u613)

(define-data-var distributer-nonce uint u0)
(define-data-var emergency-stop bool false)
(define-data-var last-distribution-timestamp uint u0)
(define-data-var min-distribution-delay uint u10)
(define-data-var max-distribution-amount uint u500000000000)
(define-data-var pool-contract principal 'SP000000000000000000002Q6VF78.pool)
(define-data-var proposal-contract principal 'SP000000000000000000002Q6VF78.proposal)
(define-data-var reentrancy-guard bool false)

(define-map distributions uint {
    proposal-id: uint,
    amount: uint,
    recipient: principal,
    timestamp: uint,
    status: (string-ascii 20),
    distributer: principal
})

(define-map distribution-nonce principal uint)

(define-read-only (get-distribution (id uint))
    (map-get? distributions id))

(define-read-only (get-last-distribution-timestamp)
    (var-get last-distribution-timestamp))

(define-read-only (get-emergency-stop)
    (var-get emergency-stop))

(define-read-only (get-min-distribution-delay)
    (var-get min-distribution-delay))

(define-read-only (get-max-distribution-amount)
    (var-get max-distribution-amount))

(define-read-only (get-pool-contract)
    (var-get pool-contract))

(define-read-only (get-proposal-contract)
    (var-get proposal-contract))

(define-read-only (get-reentrancy-guard)
    (var-get reentrancy-guard))

(define-private (validate-amount (amount uint))
    (and (> amount u0) (<= amount (var-get max-distribution-amount))))

(define-private (validate-recipient (recipient principal))
    (not (is-eq recipient (as-contract tx-sender))))

(define-private (validate-timestamp-delay)
    (>= block-height (+ (var-get last-distribution-timestamp) (var-get min-distribution-delay))))

(define-private (validate-proposal-status (status (string-ascii 20)))
    (is-eq status "active"))

(define-private (validate-votes (votes-for uint) (votes-against uint))
    (> votes-for votes-against))

(define-private (validate-pool-balance (amount uint))
    (>= (contract-call? .pool get-total-pool) amount))

(define-private (prevent-reentrancy)
    (let ((current (var-get reentrancy-guard)))
        (asserts! (not current) (err ERR-REENTRANCY-GUARD))
        (var-set reentrancy-guard true)
        (ok true)))

(define-private (release-reentrancy)
    (var-set reentrancy-guard false)
    (ok true))

(define-public (set-pool-contract (new-pool principal))
    (begin
        (asserts! (is-eq tx-sender (contract-call? .authority get-admin)) (err ERR-NOT-AUTHORIZED))
        (var-set pool-contract new-pool)
        (ok true)))

(define-public (set-proposal-contract (new-proposal principal))
    (begin
        (asserts! (is-eq tx-sender (contract-call? .authority get-admin)) (err ERR-NOT-AUTHORIZED))
        (var-set proposal-contract new-proposal)
        (ok true)))

(define-public (set-min-distribution-delay (delay uint))
    (begin
        (asserts! (is-eq tx-sender (contract-call? .authority get-admin)) (err ERR-NOT-AUTHORIZED))
        (asserts! (>= delay u1) (err ERR-INVALID-TIMESTAMP))
        (var-set min-distribution-delay delay)
        (ok true)))

(define-public (set-max-distribution-amount (amount uint))
    (begin
        (asserts! (is-eq tx-sender (contract-call? .authority get-admin)) (err ERR-NOT-AUTHORIZED))
        (asserts! (> amount u0) (err ERR-INVALID-AMOUNT))
        (var-set max-distribution-amount amount)
        (ok true)))

(define-public (toggle-emergency-stop)
    (begin
        (asserts! (is-eq tx-sender (contract-call? .authority get-admin)) (err ERR-NOT-AUTHORIZED))
        (var-set emergency-stop (not (var-get emergency-stop)))
        (ok (var-get emergency-stop))))

(define-public (distribute-funds (proposal-id uint) (recipient principal))
    (let (
            (nonce (var-get distributer-nonce))
            (current-time block-height)
            (proposal-result (contract-call? (var-get proposal-contract) get-proposal proposal-id))
            (pool-balance (contract-call? (var-get pool-contract) get-total-pool))
        )
        (asserts! (not (var-get emergency-stop)) (err ERR-EMERGENCY-STOP))
        (try! (prevent-reentrancy))
        (asserts! (validate-timestamp-delay) (err ERR-INVALID-TIMESTAMP))
        (match proposal-result
            proposal
            (begin
                (asserts! (validate-proposal-status (get status proposal)) (err ERR-PROPOSAL-INACTIVE))
                (asserts! (validate-votes (get votes-for proposal) (get votes-against proposal)) (err ERR-INSUFFICIENT-VOTES))
                (asserts! (validate-amount (get amount proposal)) (err ERR-INVALID-AMOUNT))
                (asserts! (validate-recipient recipient) (err ERR-INVALID-RECIPIENT))
                (asserts! (>= pool-balance (get amount proposal)) (err ERR-INSUFFICIENT-POOL))
                (match (as-contract (stx-transfer? (get amount proposal) tx-sender recipient))
                    success
                    (begin
                        (try! (contract-call? (var-get proposal-contract) update-status proposal-id "distributed"))
                        (map-set distributions nonce {
                            proposal-id: proposal-id,
                            amount: (get amount proposal),
                            recipient: recipient,
                            timestamp: current-time,
                            status: "success",
                            distributer: tx-sender
                        })
                        (var-set distributer-nonce (+ nonce u1))
                        (var-set last-distribution-timestamp current-time)
                        (try! (release-reentrancy))
                        (ok nonce))
                    error
                    (begin
                        (try! (release-reentrancy))
                        (err ERR-DISTRIBUTION-FAILED))))
            (err ERR-PROPOSAL-NOT-FOUND))))

(define-public (emergency-withdraw (amount uint) (to principal))
    (begin
        (asserts! (var-get emergency-stop) (err ERR-EMERGENCY-STOP))
        (asserts! (is-eq tx-sender (contract-call? .authority get-admin)) (err ERR-NOT-AUTHORIZED))
        (asserts! (validate-amount amount) (err ERR-INVALID-AMOUNT))
        (asserts! (validate-recipient to) (err ERR-INVALID-RECIPIENT))
        (as-contract (stx-transfer? amount tx-sender to))))

(define-read-only (get-next-distribution-id)
    (var-get distributer-nonce))

(define-read-only (get-distribution-count)
    (ok (var-get distributer-nonce)))

(define-read-only (get-distribution-stats)
    (ok {
        total-distributed: (var-get distributer-nonce),
        last-timestamp: (var-get last-distribution-timestamp),
        emergency-stop: (var-get emergency-stop),
        pool-balance: (contract-call? (var-get pool-contract) get-total-pool)
    }))