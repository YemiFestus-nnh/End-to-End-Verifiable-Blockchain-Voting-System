import { describe, it, expect, beforeEach } from "vitest";
import { Cl } from "@stacks/transactions";

const ERR_NOT_AUTHORIZED = 100;
const ERR_NOT_ELIGIBLE = 101;
const ERR_VOTING_CLOSED = 102;
const ERR_INVALID_ELECTION = 103;
const ERR_INVALID_COMMITMENT = 104;
const ERR_ALREADY_COMMITTED = 105;
const ERR_INVALID_TIMESTAMP = 106;
const ERR_INVALID_HASH = 107;
const ERR_ELECTION_ENDED = 108;
const ERR_COMMITMENT_EXISTS = 109;

interface Commitment {
  commitment: Buffer;
  timestamp: number;
  feePaid: number;
}

interface Election {
  candidates: string[];
  startBlock: number;
  endBlock: number;
  revealEnd: number;
}

interface VoteCommitterState {
  admin: string;
  commitmentFee: number;
  maxElections: number;
  activeElectionCount: number;
  commitments: Map<string, Commitment>;
  commitmentCount: Map<number, number>;
}

class VoteCommitterMock {
  state: VoteCommitterState = {
    admin: "ST1TEST",
    commitmentFee: 100,
    maxElections: 1000,
    activeElectionCount: 0,
    commitments: new Map(),
    commitmentCount: new Map(),
  };
  blockHeight: number = 0;
  caller: string = "ST1TEST";
  stxTransfers: Array<{ amount: number; from: string; to: string }> = [];
  electionFactory: ElectionFactoryMock;
  voterRegistry: VoterRegistryMock;

  constructor(electionFactory: ElectionFactoryMock, voterRegistry: VoterRegistryMock) {
    this.electionFactory = electionFactory;
    this.voterRegistry = voterRegistry;
    this.reset();
  }

  reset() {
    this.state = {
      admin: "ST1TEST",
      commitmentFee: 100,
      maxElections: 1000,
      activeElectionCount: 0,
      commitments: new Map(),
      commitmentCount: new Map(),
    };
    this.blockHeight = 0;
    this.caller = "ST1TEST";
    this.stxTransfers = [];
  }

  getCommitment(electionId: number, voter: string): Commitment | null {
    return this.state.commitments.get(`${electionId}-${voter}`) || null;
  }

  getCommitmentCount(electionId: number): number {
    return this.state.commitmentCount.get(electionId) || 0;
  }

  getAdmin(): string {
    return this.state.admin;
  }

  getCommitmentFee(): number {
    return this.state.commitmentFee;
  }

  getMaxElections(): number {
    return this.state.maxElections;
  }

  getActiveElectionCount(): number {
    return this.state.activeElectionCount;
  }

  setCommitmentFee(newFee: number): { ok: boolean; value: number | boolean } {
    if (this.caller !== this.state.admin) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    this.state.commitmentFee = newFee;
    return { ok: true, value: true };
  }

  setMaxElections(newMax: number): { ok: boolean; value: number | boolean } {
    if (this.caller !== this.state.admin) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (newMax <= 0) {
      return { ok: false, value: 113 }; // ERR-INVALID-UPDATE-PARAM
    }
    this.state.maxElections = newMax;
    return { ok: true, value: true };
  }

  incrementElectionCount(): { ok: boolean; value: number | boolean } {
    if (this.caller !== this.caller) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (this.state.activeElectionCount >= this.state.maxElections) {
      return { ok: false, value: 114 }; // ERR-MAX-GROUPS-EXCEEDED
    }
    this.state.activeElectionCount++;
    return { ok: true, value: true };
  }

  decrementElectionCount(): { ok: boolean; value: number | boolean } {
    if (this.caller !== this.caller) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    if (this.state.activeElectionCount <= 0) {
      return { ok: false, value: 113 }; // ERR-INVALID-UPDATE-PARAM
    }
    this.state.activeElectionCount--;
    return { ok: true, value: true };
  }

  commitVote(electionId: number, commitment: Buffer): { ok: boolean; value: number | boolean } {
    if (!this.electionFactory.getElection(electionId)) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    if (!this.voterRegistry.isEligible(this.caller).value) {
      return { ok: false, value: ERR_NOT_ELIGIBLE };
    }
    const election = this.electionFactory.getElection(electionId)!;
    if (this.blockHeight < election.startBlock || this.blockHeight > election.endBlock) {
      return { ok: false, value: ERR_VOTING_CLOSED };
    }
    if (commitment.length !== 32) {
      return { ok: false, value: ERR_INVALID_HASH };
    }
    if (this.blockHeight < this.blockHeight) {
      return { ok: false, value: ERR_INVALID_TIMESTAMP };
    }
    if (this.state.commitments.has(`${electionId}-${this.caller}`)) {
      return { ok: false, value: ERR_COMMITMENT_EXISTS };
    }
    this.stxTransfers.push({ amount: this.state.commitmentFee, from: this.caller, to: this.state.admin });
    this.state.commitments.set(`${electionId}-${this.caller}`, {
      commitment,
      timestamp: this.blockHeight,
      feePaid: this.state.commitmentFee,
    });
    const currentCount = this.getCommitmentCount(electionId);
    this.state.commitmentCount.set(electionId, currentCount + 1);
    return { ok: true, value: true };
  }

  refundCommitmentFee(electionId: number, voter: string): { ok: boolean; value: number | boolean } {
    if (this.caller !== this.state.admin) {
      return { ok: false, value: ERR_NOT_AUTHORIZED };
    }
    const commitment = this.getCommitment(electionId, voter);
    if (!commitment) {
      return { ok: false, value: ERR_INVALID_COMMITMENT };
    }
    const election = this.electionFactory.getElection(electionId);
    if (!election) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    if (this.blockHeight <= election.endBlock) {
      return { ok: false, value: ERR_VOTING_CLOSED };
    }
    this.stxTransfers.push({ amount: commitment.feePaid, from: this.state.admin, to: voter });
    this.state.commitments.delete(`${electionId}-${voter}`);
    const currentCount = this.getCommitmentCount(electionId);
    this.state.commitmentCount.set(electionId, currentCount - 1);
    return { ok: true, value: true };
  }

  hasCommitted(electionId: number, voter: string): { ok: boolean; value: boolean } {
    return { ok: true, value: this.state.commitments.has(`${electionId}-${voter}`) };
  }
}

class ElectionFactoryMock {
  state: Map<number, Election> = new Map();

  getElection(id: number): Election | null {
    return this.state.get(id) || null;
  }

  setElection(id: number, election: Election) {
    this.state.set(id, election);
  }
}

class VoterRegistryMock {
  voters: Set<string> = new Set();

  isEligible(voter: string): { ok: boolean; value: boolean } {
    return { ok: true, value: this.voters.has(voter) };
  }

  addVoter(voter: string) {
    this.voters.add(voter);
  }
}

describe("VoteCommitter", () => {
  let contract: VoteCommitterMock;
  let electionFactory: ElectionFactoryMock;
  let voterRegistry: VoterRegistryMock;

  beforeEach(() => {
    electionFactory = new ElectionFactoryMock();
    voterRegistry = new VoterRegistryMock();
    contract = new VoteCommitterMock(electionFactory, voterRegistry);
    contract.reset();
  });

  it("commits a vote successfully", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    const commitment = Buffer.alloc(32, 1);
    const result = contract.commitVote(0, commitment);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const stored = contract.getCommitment(0, "ST1TEST");
    expect(stored?.commitment).toEqual(commitment);
    expect(stored?.timestamp).toBe(0);
    expect(stored?.feePaid).toBe(100);
    expect(contract.stxTransfers).toEqual([{ amount: 100, from: "ST1TEST", to: "ST1TEST" }]);
    expect(contract.getCommitmentCount(0)).toBe(1);
  });

  it("rejects vote for invalid election", () => {
    const commitment = Buffer.alloc(32, 1);
    const result = contract.commitVote(0, commitment);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_ELECTION);
  });

  it("rejects vote for ineligible voter", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    const commitment = Buffer.alloc(32, 1);
    const result = contract.commitVote(0, commitment);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_ELIGIBLE);
  });

  it("rejects vote outside voting period", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 10, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    contract.blockHeight = 5;
    const commitment = Buffer.alloc(32, 1);
    const result = contract.commitVote(0, commitment);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_VOTING_CLOSED);
  });

  it("rejects invalid commitment hash length", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    const commitment = Buffer.alloc(31, 1);
    const result = contract.commitVote(0, commitment);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_HASH);
  });

  it("rejects duplicate commitment", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    const commitment = Buffer.alloc(32, 1);
    contract.commitVote(0, commitment);
    const result = contract.commitVote(0, commitment);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_COMMITMENT_EXISTS);
  });

  it("sets commitment fee successfully", () => {
    const result = contract.setCommitmentFee(200);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getCommitmentFee()).toBe(200);
  });

  it("rejects set commitment fee by non-admin", () => {
    contract.caller = "ST2FAKE";
    const result = contract.setCommitmentFee(200);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("sets max elections successfully", () => {
    const result = contract.setMaxElections(500);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getMaxElections()).toBe(500);
  });

  it("rejects set max elections by non-admin", () => {
    contract.caller = "ST2FAKE";
    const result = contract.setMaxElections(500);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects set max elections with zero", () => {
    const result = contract.setMaxElections(0);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(113);
  });

  it("increments election count successfully", () => {
    const result = contract.incrementElectionCount();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getActiveElectionCount()).toBe(1);
  });

  it("rejects increment election count at max", () => {
    contract.state.activeElectionCount = 1000;
    const result = contract.incrementElectionCount();
    expect(result.ok).toBe(false);
    expect(result.value).toBe(114);
  });

  it("decrements election count successfully", () => {
    contract.state.activeElectionCount = 1;
    const result = contract.decrementElectionCount();
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getActiveElectionCount()).toBe(0);
  });

  it("rejects decrement election count at zero", () => {
    const result = contract.decrementElectionCount();
    expect(result.ok).toBe(false);
    expect(result.value).toBe(113);
  });

  it("refunds commitment fee successfully", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    contract.blockHeight = 0;
    contract.commitVote(0, Buffer.alloc(32, 1));
    contract.blockHeight = 101;
    const result = contract.refundCommitmentFee(0, "ST1TEST");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.getCommitment(0, "ST1TEST")).toBe(null);
    expect(contract.stxTransfers).toContainEqual({ amount: 100, from: "ST1TEST", to: "ST1TEST" });
    expect(contract.getCommitmentCount(0)).toBe(0);
  });

  it("rejects refund by non-admin", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    contract.blockHeight = 0;
    contract.commitVote(0, Buffer.alloc(32, 1));
    contract.caller = "ST2FAKE";
    contract.blockHeight = 101;
    const result = contract.refundCommitmentFee(0, "ST1TEST");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_NOT_AUTHORIZED);
  });

  it("rejects refund for non-existent commitment", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    contract.blockHeight = 101;
    const result = contract.refundCommitmentFee(0, "ST1TEST");
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_COMMITMENT);
  });

  it("checks commitment status correctly", () => {
    electionFactory.setElection(0, { candidates: ["ST2TEST"], startBlock: 0, endBlock: 100, revealEnd: 200 });
    voterRegistry.addVoter("ST1TEST");
    contract.commitVote(0, Buffer.alloc(32, 1));
    const result = contract.hasCommitted(0, "ST1TEST");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const result2 = contract.hasCommitted(0, "ST2FAKE");
    expect(result2.ok).toBe(true);
    expect(result2.value).toBe(false);
  });
});