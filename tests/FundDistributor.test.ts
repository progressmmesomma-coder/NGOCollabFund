import { describe, it, expect, beforeEach, vi } from "vitest";
import { Cl, ClarityValue, uintCV, stringAsciiCV, someCV, noneCV, principalCV } from "@stacks/transactions";

interface Distribution {
  "proposal-id": number;
  amount: bigint;
  recipient: string;
  timestamp: number;
  status: string;
  distributer: string;
}

interface Proposal {
  "proposer": string;
  "description": string;
  "amount": bigint;
  "status": string;
  "votes-for": bigint;
  "votes-against": bigint;
}

interface PoolMock {
  getTotalPool: () => ClarityValue;
  stxTransfer: (amount: bigint, sender: string, recipient: string) => { isOk: boolean; value?: any; error?: number };
}

interface ProposalMock {
  getProposal: (id: number) => { isOk: boolean; value?: Proposal; error?: number };
  updateStatus: (id: number, status: string) => { isOk: boolean; value?: boolean; error?: number };
}

interface AuthorityMock {
  getAdmin: () => string;
}

class FundDistributorMock {
  state = {
    distributerNonce: 0,
    emergencyStop: false,
    lastDistributionTimestamp: 0,
    minDistributionDelay: 10,
    maxDistributionAmount: 500_000_000_000n,
    poolContract: "SP000000000000000000002Q6VF78.pool",
    proposalContract: "SP000000000000000000002Q6VF78.proposal",
    reentrancyGuard: false,
    distributions: new Map<number, Distribution>(),
  };

  contracts = {
    pool: {
      getTotalPool: vi.fn(),
      stxTransfer: vi.fn(),
    } as unknown as PoolMock,
    proposal: {
      getProposal: vi.fn(),
      updateStatus: vi.fn(),
    } as unknown as ProposalMock,
    authority: {
      getAdmin: vi.fn(() => "ST1ADMIN"),
    } as AuthorityMock,
  };

  blockHeight = 100;
  sender = "ST1DISTRIBUTER";

  reset() {
    this.state = {
      distributerNonce: 0,
      emergencyStop: false,
      lastDistributionTimestamp: 0,
      minDistributionDelay: 10,
      maxDistributionAmount: 500_000_000_000n,
      poolContract: "SP000000000000000000002Q6VF78.pool",
      proposalContract: "SP000000000000000000002Q6VF78.proposal",
      reentrancyGuard: false,
      distributions: new Map(),
    };
    this.blockHeight = 100;
    this.sender = "ST1DISTRIBUTER";
    vi.clearAllMocks();
  }

  private preventReentrancy() {
    if (this.state.reentrancyGuard) return { isOk: false, error: 613 };
    this.state.reentrancyGuard = true;
    return { isOk: true };
  }

  private releaseReentrancy() {
    this.state.reentrancyGuard = false;
    return { isOk: true };
  }

  setPoolContract(newPool: string) {
    if (this.contracts.authority.getAdmin() !== this.sender) return { isOk: false, error: 600 };
    this.state.poolContract = newPool;
    return { isOk: true };
  }

  setProposalContract(newProposal: string) {
    if (this.contracts.authority.getAdmin() !== this.sender) return { isOk: false, error: 600 };
    this.state.proposalContract = newProposal;
    return { isOk: true };
  }

  setMinDistributionDelay(delay: number) {
    if (this.contracts.authority.getAdmin() !== this.sender) return { isOk: false, error: 600 };
    if (delay < 1) return { isOk: false, error: 611 };
    this.state.minDistributionDelay = delay;
    return { isOk: true };
  }

  setMaxDistributionAmount(amount: bigint) {
    if (this.contracts.authority.getAdmin() !== this.sender) return { isOk: false, error: 600 };
    if (amount <= 0n) return { isOk: false, error: 605 };
    this.state.maxDistributionAmount = amount;
    return { isOk: true };
  }

  toggleEmergencyStop() {
    if (this.contracts.authority.getAdmin() !== this.sender) return { isOk: false, error: 600 };
    this.state.emergencyStop = !this.state.emergencyStop;
    return { isOk: true, value: this.state.emergencyStop };
  }

  distributeFunds(proposalId: number, recipient: string) {
    if (this.state.emergencyStop) return { isOk: false, error: 610 };
    const reentrancy = this.preventReentrancy();
    if (!reentrancy.isOk) return reentrancy;

    if (this.blockHeight < this.state.lastDistributionTimestamp + this.state.minDistributionDelay) {
      this.releaseReentrancy();
      return { isOk: false, error: 611 };
    }

    const proposalResult = this.contracts.proposal.getProposal(proposalId);
    if (!proposalResult.isOk || !proposalResult.value) {
      this.releaseReentrancy();
      return { isOk: false, error: 601 };
    }

    const proposal = proposalResult.value;
    if (proposal.status !== "active") {
      this.releaseReentrancy();
      return { isOk: false, error: 602 };
    }

    if (proposal["votes-for"] <= proposal["votes-against"]) {
      this.releaseReentrancy();
      return { isOk: false, error: 603 };
    }

    const amount = proposal.amount;
    if (amount <= 0n || amount > this.state.maxDistributionAmount) {
      this.releaseReentrancy();
      return { isOk: false, error: 605 };
    }

    if (recipient === "SP000000000000000000002Q6VF78.distributor") {
      this.releaseReentrancy();
      return { isOk: false, error: 606 };
    }

    const poolBalance = this.contracts.pool.getTotalPool();
    if (typeof poolBalance.value === "bigint" && poolBalance.value < amount) {
      this.releaseReentrancy();
      return { isOk: false, error: 612 };
    }

    const transfer = this.contracts.pool.stxTransfer(amount, "SP000000000000000000002Q6VF78.distributor", recipient);
    if (!transfer.isOk) {
      this.releaseReentrancy();
      return { isOk: false, error: 604 };
    }

    const update = this.contracts.proposal.updateStatus(proposalId, "distributed");
    if (!update.isOk) {
      this.releaseReentrancy();
      return { isOk: false, error: 608 };
    }

    const id = this.state.distributerNonce;
    this.state.distributions.set(id, {
      "proposal-id": proposalId,
      amount,
      recipient,
      timestamp: this.blockHeight,
      status: "success",
      distributer: this.sender,
    });

    this.state.distributerNonce++;
    this.state.lastDistributionTimestamp = this.blockHeight;
    this.releaseReentrancy();
    return { isOk: true, value: id };
  }

  getDistribution(id: number): Distribution | null {
    return this.state.distributions.get(id) ?? null;
  }

  getNextDistributionId() {
    return this.state.distributerNonce;
  }

  getDistributionCount() {
    return { isOk: true, value: this.state.distributerNonce };
  }
}

describe("FundDistributor", () => {
  let mock: FundDistributorMock;

  beforeEach(() => {
    mock = new FundDistributorMock();
    mock.reset();
    mock.contracts.pool.getTotalPool.mockReturnValue(uintCV(1000000000000n));
    mock.contracts.pool.stxTransfer.mockReturnValue({ isOk: true });
    mock.contracts.proposal.updateStatus.mockReturnValue({ isOk: true, value: true });
  });

  it("distributes funds successfully with valid proposal", () => {
    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: {
        proposer: "ST1NGO",
        description: "Medical supplies",
        amount: 1000000000n,
        status: "active",
        "votes-for": 750000000n,
        "votes-against": 200000000n,
      },
    });

    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(true);
    expect(result.value).toBe(0);

    const dist = mock.getDistribution(0);
    expect(dist?.amount).toBe(1000000000n);
    expect(dist?.status).toBe("success");
    expect(dist?.recipient).toBe("ST1RECIPIENT");
  });

  it("enforces minimum delay between distributions", () => {
    mock.blockHeight = 100;
    mock.state.lastDistributionTimestamp = 95;

    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: {
        amount: 1000000000n,
        status: "active",
        "votes-for": 800000000n,
        "votes-against": 100000000n,
      },
    });

    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(611);
  });

  it("rejects proposal not found", () => {
    mock.contracts.proposal.getProposal.mockReturnValue({ isOk: false, error: 601 });
    const result = mock.distributeFunds(99, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(601);
  });

  it("rejects inactive proposal", () => {
    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: { status: "distributed", amount: 1000000000n, "votes-for": 1n, "votes-against": 0n },
    });
    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(602);
  });

  it("rejects if votes-for not greater than votes-against", () => {
    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: {
        status: "active",
        amount: 1000000000n,
        "votes-for": 500000000n,
        "votes-against": 600000000n,
      },
    });
    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(603);
  });

  it("rejects amount exceeding max limit", () => {
    mock.state.maxDistributionAmount = 500000000n;
    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: {
        status: "active",
        amount: 1000000000n,
        "votes-for": 800000000n,
        "votes-against": 100000000n,
      },
    });
    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(605);
  });

  it("rejects self-transfer to contract", () => {
    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: {
        status: "active",
        amount: 1000000000n,
        "votes-for": 800000000n,
        "votes-against": 100000000n,
      },
    });
    const result = mock.distributeFunds(1, "SP000000000000000000002Q6VF78.distributor");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(606);
  });

  it("rejects if pool has insufficient balance", () => {
    mock.contracts.pool.getTotalPool.mockReturnValue(uintCV(500000000n));
    mock.contracts.proposal.getProposal.mockReturnValue({
      isOk: true,
      value: {
        status: "active",
        amount: 1000000000n,
        "votes-for": 800000000n,
        "votes-against": 100000000n,
      },
    });
    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(612);
  });

  it("prevents reentrancy attack", () => {
    mock.state.reentrancyGuard = true;
    const result = mock.distributeFunds(1, "ST1RECIPIENT");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(613);
  });

  it("allows admin to set pool contract", () => {
    mock.sender = "ST1ADMIN";
    const result = mock.setPoolContract("ST2NEWPOOL");
    expect(result.isOk).toBe(true);
    expect(mock.state.poolContract).toBe("ST2NEWPOOL");
  });

  it("rejects non-admin from setting pool contract", () => {
    const result = mock.setPoolContract("ST2NEWPOOL");
    expect(result.isOk).toBe(false);
    expect(result.error).toBe(600);
  });

  it("tracks multiple distributions correctly", () => {
    mock.contracts.proposal.getProposal.mockImplementation((id) => ({
      isOk: true,
      value: {
        status: "active",
        amount: 1000000000n + BigInt(id * 100000000),
        "votes-for": 800000000n,
        "votes-against": 100000000n,
      },
    }));

    mock.distributeFunds(1, "ST1A");
    mock.blockHeight += 11;
    mock.distributeFunds(2, "ST1B");

    expect(mock.getDistributionCount().value).toBe(2);
    expect(mock.getDistribution(0)?.recipient).toBe("ST1A");
    expect(mock.getDistribution(1)?.recipient).toBe("ST1B");
  });
});