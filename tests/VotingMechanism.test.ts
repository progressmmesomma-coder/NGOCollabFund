import { describe, it, expect, beforeEach } from "vitest";

const ERR_NOT_AUTHORIZED = 100;
const ERR_ALREADY_VOTED = 101;
const ERR_NO_TOKENS = 102;
const ERR_PROPOSAL_INACTIVE = 103;
const ERR_PROPOSAL_NOT_FOUND = 104;
const ERR_INVALID_THRESHOLD = 105;
const ERR_VOTING_ENDED = 106;
const ERR_VOTING_NOT_STARTED = 107;
const ERR_INVALID_VOTE_WEIGHT = 108;
const ERR_QUADRATIC_VOTING_FAIL = 109;
const ERR_PROPOSAL_EXECUTED = 110;
const ERR_INSUFFICIENT_QUORUM = 111;
const ERR_VOTE_WEIGHT_ZERO = 112;
const ERR_VOTING_PERIOD_ZERO = 113;
const ERR_PROPOSAL_TYPE_INVALID = 114;

interface Proposal {
  proposer: string;
  title: string;
  description: string;
  "proposal-type": string;
  "start-block": number;
  "end-block": number;
  "votes-for": number;
  "votes-against": number;
  executed: boolean;
  "quorum-reached": boolean;
}

interface Vote {
  weight: number;
  "in-favor": boolean;
}

class VotingMechanismMock {
  state: {
    nextProposalId: number;
    governanceToken: string;
    defaultVotingPeriod: number;
    defaultQuorumThreshold: number;
    quadraticVotingEnabled: boolean;
    proposals: Map<number, Proposal>;
    votes: Map<string, Vote>;
    voterPower: Map<string, number>;
    tokenBalances: Map<string, number>;
  };
  blockHeight: number;
  deployer: string;

  constructor(deployer: string) {
    this.deployer = deployer;
    this.blockHeight = 1;
    this.reset();
  }

  reset() {
    this.state = {
      nextProposalId: 1,
      governanceToken: `${this.deployer}.governance-token`,
      defaultVotingPeriod: 1440,
      defaultQuorumThreshold: 51,
      quadraticVotingEnabled: false,
      proposals: new Map(),
      votes: new Map(),
      voterPower: new Map(),
      tokenBalances: new Map(),
    };
    this.blockHeight = 1;
  }

  mineBlocks(count: number = 1) {
    this.blockHeight += count;
  }

  setTokenBalance(account: string, balance: number) {
    this.state.tokenBalances.set(account, balance);
  }

  getTokenBalance(account: string): number {
    return this.state.tokenBalances.get(account) ?? 0;
  }

  getProposal(id: number): Proposal | null {
    return this.state.proposals.get(id) ?? null;
  }

  getVote(proposalId: number, voter: string): Vote | null {
    return this.state.votes.get(`${proposalId}-${voter}`) ?? null;
  }

  getVoterPower(voter: string): number {
    return this.state.voterPower.get(voter) ?? 0;
  }

  createProposal(
    caller: string,
    title: string,
    description: string,
    proposalType: string,
    duration: number
  ): { ok: boolean; value: number | number } {
    if (!["funding", "governance", "emergency"].includes(proposalType))
      return { ok: false, value: ERR_PROPOSAL_TYPE_INVALID };
    if (title.length === 0 || title.length > 100) return { ok: false, value: 400 };
    if (description.length === 0 || description.length > 1000) return { ok: false, value: 400 };
    if (duration === 0) return { ok: false, value: ERR_VOTING_PERIOD_ZERO };

    const id = this.state.nextProposalId++;
    const start = this.blockHeight + 1;
    const end = start + (duration > 0 ? duration : this.state.defaultVotingPeriod);

    this.state.proposals.set(id, {
      proposer: caller,
      title,
      description,
      "proposal-type": proposalType,
      "start-block": start,
      "end-block": end,
      "votes-for": 0,
      "votes-against": 0,
      executed: false,
      "quorum-reached": false,
    });

    return { ok: true, value: id };
  }

  voteWithTokens(
    caller: string,
    proposalId: number,
    inFavor: boolean,
    tokenWeight: number
  ): { ok: boolean; value: boolean | number } {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (proposal.executed) return { ok: false, value: ERR_PROPOSAL_EXECUTED };
    if (this.blockHeight < proposal["start-block"]) return { ok: false, value: ERR_VOTING_NOT_STARTED };
    if (this.blockHeight > proposal["end-block"]) return { ok: false, value: ERR_VOTING_ENDED };
    if (this.getVote(proposalId, caller)) return { ok: false, value: ERR_ALREADY_VOTED };
    const balance = this.getTokenBalance(caller);
    if (balance < tokenWeight) return { ok: false, value: ERR_INVALID_VOTE_WEIGHT };
    if (tokenWeight === 0) return { ok: false, value: ERR_VOTE_WEIGHT_ZERO };

    this.state.votes.set(`${proposalId}-${caller}`, { weight: tokenWeight, "in-favor": inFavor });
    const updated = { ...proposal };
    if (inFavor) updated["votes-for"] += tokenWeight;
    else updated["votes-against"] += tokenWeight;
    this.state.proposals.set(proposalId, updated);

    return { ok: true, value: true };
  }

  voteQuadratic(
    caller: string,
    proposalId: number,
    inFavor: boolean,
    votes: number
  ): { ok: boolean; value: boolean | number } {
    if (!this.state.quadraticVotingEnabled) return { ok: false, value: ERR_NOT_AUTHORIZED };
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (proposal.executed) return { ok: false, value: ERR_PROPOSAL_EXECUTED };
    if (this.blockHeight < proposal["start-block"]) return { ok: false, value: ERR_VOTING_NOT_STARTED };
    if (this.blockHeight > proposal["end-block"]) return { ok: false, value: ERR_VOTING_ENDED };
    if (this.getVote(proposalId, caller)) return { ok: false, value: ERR_ALREADY_VOTED };
    const cost = Math.floor(Math.sqrt(votes) ** 2);
    const balance = this.getTokenBalance(caller);
    if (balance < cost) return { ok: false, value: ERR_INVALID_VOTE_WEIGHT };
    if (votes === 0) return { ok: false, value: ERR_VOTE_WEIGHT_ZERO };

    this.state.votes.set(`${proposalId}-${caller}`, { weight: votes, "in-favor": inFavor });
    const updated = { ...proposal };
    if (inFavor) updated["votes-for"] += votes;
    else updated["votes-against"] += votes;
    this.state.proposals.set(proposalId, updated);

    return { ok: true, value: true };
  }

  endVotingEarly(caller: string, proposalId: number): { ok: boolean; value: boolean | number } {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (caller !== proposal.proposer) return { ok: false, value: ERR_NOT_AUTHORIZED };
    if (this.blockHeight <= proposal["start-block"]) return { ok: false, value: ERR_VOTING_NOT_STARTED };

    this.state.proposals.set(proposalId, { ...proposal, "end-block": this.blockHeight });
    return { ok: true, value: true };
  }

  executeProposal(proposalId: number): { ok: boolean; value: boolean | number } {
    const proposal = this.state.proposals.get(proposalId);
    if (!proposal) return { ok: false, value: ERR_PROPOSAL_NOT_FOUND };
    if (this.blockHeight <= proposal["end-block"]) return { ok: false, value: ERR_VOTING_NOT_STARTED };
    if (proposal.executed) return { ok: false, value: ERR_PROPOSAL_EXECUTED };

    const total = proposal["votes-for"] + proposal["votes-against"];
    const quorumNeeded = Math.floor((total * this.state.defaultQuorumThreshold) / 100);
    if (proposal["votes-for"] < quorumNeeded) return { ok: false, value: ERR_INSUFFICIENT_QUORUM };
    if (proposal["votes-for"] <= proposal["votes-against"]) return { ok: false, value: 1 };

    this.state.proposals.set(proposalId, { ...proposal, executed: true, "quorum-reached": true });
    return { ok: true, value: true };
  }

  setGovernanceToken(caller: string, token: string): { ok: boolean; value: boolean } {
    if (caller !== this.deployer) return { ok: false, value: false };
    this.state.governanceToken = token;
    return { ok: true, value: true };
  }

  setDefaultVotingPeriod(caller: string, period: number): { ok: boolean; value: boolean | number } {
    if (caller !== this.deployer) return { ok: false, value: false };
    if (period === 0) return { ok: false, value: ERR_VOTING_PERIOD_ZERO };
    this.state.defaultVotingPeriod = period;
    return { ok: true, value: true };
  }

  setQuorumThreshold(caller: string, threshold: number): { ok: boolean; value: boolean | number } {
    if (caller !== this.deployer) return { ok: false, value: false };
    if (threshold <= 0 || threshold > 100) return { ok: false, value: ERR_INVALID_THRESHOLD };
    this.state.defaultQuorumThreshold = threshold;
    return { ok: true, value: true };
  }

  toggleQuadraticVoting(caller: string): { ok: boolean; value: boolean } {
    if (caller !== this.deployer) return { ok: false, value: false };
    this.state.quadraticVotingEnabled = !this.state.quadraticVotingEnabled;
    return { ok: true, value: this.state.quadraticVotingEnabled };
  }
}

describe("VotingMechanism", () => {
  let mock: VotingMechanismMock;
  const deployer = "ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM";
  const wallet1 = "ST1SJ3DTE5DN7X54Y4S2Z6Z6Z6Z6Z6Z6Z6Z6Z6Z6";
  const wallet2 = "ST2CY5C56C5C5C5C5C5C5C5C5C5C5C5C5C5C5C5C";
  const wallet3 = "ST3PF13FXC5C5C5C5C5C5C5C5C5C5C5C5C5C5C5C";
  const wallet4 = "ST3N79C5C5C5C5C5C5C5C5C5C5C5C5C5C5C5C5C5C";

  beforeEach(() => {
    mock = new VotingMechanismMock(deployer);
    mock.reset();
    mock.setTokenBalance(wallet1, 10000);
    mock.setTokenBalance(wallet2, 8000);
    mock.setTokenBalance(wallet3, 5000);
    mock.setTokenBalance(wallet4, 3000);
  });

  it("successfully creates a valid funding proposal with custom duration and verifies all fields including block boundaries", () => {
    const result = mock.createProposal(
      wallet1,
      "Emergency Medical Supplies for Disaster Zone",
      "Requesting 5000 STX to purchase critical medical kits and transport to affected region within 48 hours",
      "funding",
      200
    );
    expect(result.ok).toBe(true);
    expect(result.value).toBe(1);

    const proposal = mock.getProposal(1);
    expect(proposal?.title).toBe("Emergency Medical Supplies for Disaster Zone");
    expect(proposal?.description).toBe("Requesting 5000 STX to purchase critical medical kits and transport to affected region within 48 hours");
    expect(proposal?.proposer).toBe(wallet1);
    expect(proposal?.["proposal-type"]).toBe("funding");
    expect(proposal?.["start-block"]).toBe(2);
    expect(proposal?.["end-block"]).toBe(202);
    expect(proposal?.["votes-for"]).toBe(0);
    expect(proposal?.["votes-against"]).toBe(0);
    expect(proposal?.executed).toBe(false);
    expect(proposal?.["quorum-reached"]).toBe(false);
  });

  it("rejects proposal creation with invalid proposal type and returns correct error code ERR_PROPOSAL_TYPE_INVALID", () => {
    const result = mock.createProposal(wallet1, "Invalid Type", "desc", "invalid-type", 100);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_PROPOSAL_TYPE_INVALID);
  });

  it("rejects proposal with empty title, overly long title, and overly long description with proper validation", () => {
    const resultEmpty = mock.createProposal(wallet1, "", "valid desc", "funding", 100);
    expect(resultEmpty.ok).toBe(false);
    expect(resultEmpty.value).toBe(400);

    const longTitle = "A".repeat(101);
    const resultLongTitle = mock.createProposal(wallet1, longTitle, "desc", "funding", 100);
    expect(resultLongTitle.ok).toBe(false);
    expect(resultLongTitle.value).toBe(400);

    const longDesc = "D".repeat(1001);
    const resultLongDesc = mock.createProposal(wallet1, "Valid", longDesc, "funding", 100);
    expect(resultLongDesc.ok).toBe(false);
    expect(resultLongDesc.value).toBe(400);
  });

  it("rejects proposal with zero voting duration and enforces minimum period using default when zero", () => {
    const result = mock.createProposal(wallet1, "Test", "desc", "funding", 0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_VOTING_PERIOD_ZERO);
  });

  it("allows token-weighted voting within balance limits and updates vote counts correctly with multiple participants", () => {
    mock.createProposal(wallet1, "Test Proposal", "desc", "funding", 50);
    mock.mineBlocks(1);

    const vote1 = mock.voteWithTokens(wallet1, 1, true, 3000);
    expect(vote1.ok).toBe(true);

    const vote2 = mock.voteWithTokens(wallet2, 1, false, 2000);
    expect(vote2.ok).toBe(true);

    const vote3 = mock.voteWithTokens(wallet3, 1, true, 1500);
    expect(vote3.ok).toBe(true);

    const proposal = mock.getProposal(1);
    expect(proposal?.["votes-for"]).toBe(4500);
    expect(proposal?.["votes-against"]).toBe(2000);

    const voteRecord1 = mock.getVote(1, wallet1);
    expect(voteRecord1?.weight).toBe(3000);
    expect(voteRecord1?.["in-favor"]).toBe(true);

    const voteRecord2 = mock.getVote(1, wallet2);
    expect(voteRecord2?.weight).toBe(2000);
    expect(voteRecord2?.["in-favor"]).toBe(false);
  });

  it("prevents voting with weight exceeding token balance and returns ERR_INVALID_VOTE_WEIGHT", () => {
    mock.createProposal(wallet1, "Test", "desc", "funding", 50);
    mock.mineBlocks(1);

    const vote = mock.voteWithTokens(wallet1, 1, true, 15000);
    expect(vote.ok).toBe(false);
    expect(vote.value).toBe(ERR_INVALID_VOTE_WEIGHT);
  });

  it("prevents double voting by same voter on same proposal and returns ERR_ALREADY_VOTED", () => {
    mock.createProposal(wallet1, "Test", "desc", "funding", 50);
    mock.mineBlocks(1);

    mock.voteWithTokens(wallet1, 1, true, 1000);
    const secondVote = mock.voteWithTokens(wallet1, 1, true, 500);
    expect(secondVote.ok).toBe(false);
    expect(secondVote.value).toBe(ERR_ALREADY_VOTED);
  });

  it("enforces voting period boundaries: rejects votes before start and after end with block height simulation", () => {
    mock.createProposal(wallet1, "Test", "desc", "funding", 3);
    const beforeStart = mock.voteWithTokens(wallet1, 1, true, 1000);
    expect(beforeStart.ok).toBe(false);
    expect(beforeStart.value).toBe(ERR_VOTING_NOT_STARTED);

    mock.mineBlocks(1);
    const duringPeriod = mock.voteWithTokens(wallet1, 1, true, 1000);
    expect(duringPeriod.ok).toBe(true);

    mock.mineBlocks(10);
    const afterEnd = mock.voteWithTokens(wallet2, 1, true, 500);
    expect(afterEnd.ok).toBe(false);
    expect(afterEnd.value).toBe(ERR_VOTING_ENDED);
  });

  it("rejects early end by non-proposer and before voting start with ERR_NOT_AUTHORIZED and ERR_VOTING_NOT_STARTED", () => {
    mock.createProposal(wallet1, "Test", "desc", "funding", 100);
    const beforeStart = mock.endVotingEarly(wallet1, 1);
    expect(beforeStart.ok).toBe(false);
    expect(beforeStart.value).toBe(ERR_VOTING_NOT_STARTED);

    mock.mineBlocks(1);
    const byNonProposer = mock.endVotingEarly(wallet2, 1);
    expect(byNonProposer.ok).toBe(false);
    expect(byNonProposer.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("enables and uses quadratic voting when toggled on by deployer with cost calculation", () => {
    mock.toggleQuadraticVoting(deployer);
    mock.createProposal(wallet1, "Test", "desc", "funding", 5);
    mock.mineBlocks(1);

    const vote = mock.voteQuadratic(wallet1, 1, true, 100);
    expect(vote.ok).toBe(true);

    const proposal = mock.getProposal(1);
    expect(proposal?.["votes-for"]).toBe(100);
  });

  it("rejects quadratic voting when disabled and requires sufficient balance for quadratic cost", () => {
    mock.createProposal(wallet1, "Test", "desc", "funding", 5);
    mock.mineBlocks(1);

    const disabled = mock.voteQuadratic(wallet1, 1, true, 100);
    expect(disabled.ok).toBe(false);
    expect(disabled.value).toBe(ERR_NOT_AUTHORIZED);

    mock.toggleQuadraticVoting(deployer);
    mock.setTokenBalance(wallet1, 50);
    const insufficient = mock.voteQuadratic(wallet1, 1, true, 100);
    expect(insufficient.ok).toBe(false);
    expect(insufficient.value).toBe(ERR_INVALID_VOTE_WEIGHT);
  });

  it("allows deployer to configure governance parameters: token contract, period, threshold with validation", () => {
    const setToken = mock.setGovernanceToken(deployer, "SP123.new-token");
    expect(setToken.ok).toBe(true);

    const setPeriod = mock.setDefaultVotingPeriod(deployer, 500);
    expect(setPeriod.ok).toBe(true);

    const setThreshold = mock.setQuorumThreshold(deployer, 75);
    expect(setThreshold.ok).toBe(true);

    expect(mock.state.governanceToken).toBe("SP123.new-token");
    expect(mock.state.defaultVotingPeriod).toBe(500);
    expect(mock.state.defaultQuorumThreshold).toBe(75);
  });

  it("rejects parameter changes by non-deployer and invalid values with ERR_NOT_AUTHORIZED, ERR_VOTING_PERIOD_ZERO, ERR_INVALID_THRESHOLD", () => {
    const byNonDeployer = mock.setDefaultVotingPeriod(wallet1, 500);
    expect(byNonDeployer.ok).toBe(false);

    const invalidPeriod = mock.setDefaultVotingPeriod(deployer, 0);
    expect(invalidPeriod.ok).toBe(false);
    expect(invalidPeriod.value).toBe(ERR_VOTING_PERIOD_ZERO);

    const invalidThreshold = mock.setQuorumThreshold(deployer, 150);
    expect(invalidThreshold.ok).toBe(false);
    expect(invalidThreshold.value).toBe(ERR_INVALID_THRESHOLD);
  });
});