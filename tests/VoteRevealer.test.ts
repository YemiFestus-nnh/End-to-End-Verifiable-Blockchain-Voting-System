import { describe, it, expect, beforeEach } from "vitest";
import { stringUtf8CV, uintCV, principalCV, bufferCV, listCV, noneCV } from "@stacks/transactions";
import * as crypto from "crypto";

const ERR_INVALID_ELECTION = 200;
const ERR_NOT_ELIGIBLE = 201;
const ERR_REVEAL_PERIOD = 202;
const ERR_INVALID_COMMITMENT = 203;
const ERR_DUPLICATE_REVEAL = 204;
const ERR_INVALID_VOTE = 205;
const ERR_INVALID_SALT = 206;
const ERR_REVEAL_EXPIRED = 207;
const ERR_CHALLENGE_PERIOD = 208;
const ERR_INVALID_CHALLENGE = 209;
const ERR_CHALLENGE_ALREADY = 210;
const ERR_NOT_REVEALED = 211;
const ERR_CHALLENGE_FEE = 212;
const ERR_RESOLVE_UNAUTHORIZED = 213;
const ERR_INVALID_WITHDRAW = 214;
const ERR_ALREADY_CHALLENGED = 215;
const ERR_VOTE_NOT_VALID = 216;

interface ElectionConfig {
  candidates: string[];
  startBlock: bigint;
  endBlock: bigint;
  revealEnd: bigint;
  challengeEnd: bigint;
}

interface RevealedVote {
  vote: string;
  salt: Buffer;
  timestamp: bigint;
  verified: boolean;
}

interface Challenge {
  electionId: bigint;
  challenger: string;
  voter: string;
  challengeTimestamp: bigint;
  resolved: boolean;
  resolution: boolean;
}

interface Result<T> {
  ok: boolean;
  value: T;
}

class VoteRevealerMock {
  state: {
    revealFee: bigint;
    challengeFee: bigint;
    challengePeriod: bigint;
    admin: string;
    nextChallengeId: bigint;
    revealedVotes: Map<string, RevealedVote>;
    commitments: Map<string, Buffer>;
    challenges: Map<string, Challenge>;
    challengeFees: Map<string, string>;
    electionConfig: Map<string, ElectionConfig>;
  } = {
    revealFee: BigInt(100),
    challengeFee: BigInt(500),
    challengePeriod: BigInt(100),
    admin: "ST1ADMIN",
    nextChallengeId: BigInt(0),
    revealedVotes: new Map(),
    commitments: new Map(),
    challenges: new Map(),
    challengeFees: new Map(),
    electionConfig: new Map(),
  };
  blockHeight: bigint = BigInt(0);
  caller: string = "ST1VOTER";

  constructor() {
    this.reset();
  }

  reset() {
    this.state = {
      revealFee: BigInt(100),
      challengeFee: BigInt(500),
      challengePeriod: BigInt(100),
      admin: "ST1ADMIN",
      nextChallengeId: BigInt(0),
      revealedVotes: new Map(),
      commitments: new Map(),
      challenges: new Map(),
      challengeFees: new Map(),
      electionConfig: new Map(),
    };
    this.blockHeight = BigInt(0);
    this.caller = "ST1VOTER";
  }

  private computeCommitment(vote: string, salt: Buffer): Buffer {
    const voteBuffer = Buffer.from(vote, "utf8");
    const fullBuffer = Buffer.concat([voteBuffer, salt]);
    const hash = crypto.createHash("sha256").update(fullBuffer).digest();
    return hash.slice(0, 20);
  }

  setAdmin(newAdmin: string): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: false };
    this.state.admin = newAdmin;
    return { ok: true, value: true };
  }

  setRevealFee(newFee: bigint): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: false };
    this.state.revealFee = newFee;
    return { ok: true, value: true };
  }

  setChallengeFee(newFee: bigint): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: false };
    this.state.challengeFee = newFee;
    return { ok: true, value: true };
  }

  setChallengePeriod(newPeriod: bigint): Result<boolean> {
    if (this.caller !== this.state.admin) return { ok: false, value: false };
    this.state.challengePeriod = newPeriod;
    return { ok: true, value: true };
  }

  initElectionConfig(
    electionId: bigint,
    candidates: string[],
    startBlock: bigint,
    endBlock: bigint,
    revealEnd: bigint
  ): Result<boolean> {
    if (this.caller !== this.state.admin) {
      return { ok: false, value: ERR_RESOLVE_UNAUTHORIZED };
    }
    if (candidates.length === 0) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    if (endBlock <= startBlock) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    if (revealEnd <= endBlock) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    const challengeEnd = revealEnd + this.state.challengePeriod;
    this.state.electionConfig.set(electionId.toString(), {
      candidates,
      startBlock,
      endBlock,
      revealEnd,
      challengeEnd,
    });
    return { ok: true, value: true };
  }

  commitVote(electionId: bigint, commitment: Buffer): Result<boolean> {
    const key = `${electionId}-${this.caller}`;
    if (!this.state.electionConfig.has(electionId.toString())) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    if (this.state.commitments.has(key)) {
      return { ok: false, value: ERR_DUPLICATE_REVEAL };
    }
    this.state.commitments.set(key, commitment);
    return { ok: true, value: true };
  }

  revealVote(electionId: bigint, vote: string, salt: Buffer): Result<boolean> {
    const configStr = electionId.toString();
    const config = this.state.electionConfig.get(configStr);
    if (!config) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    const current = this.blockHeight;
    if (!(current > config.endBlock && current <= config.revealEnd)) {
      return { ok: false, value: ERR_REVEAL_PERIOD };
    }
    const key = `${electionId}-${this.caller}`;
    const commitment = this.state.commitments.get(key);
    if (!commitment) {
      return { ok: false, value: ERR_NOT_REVEALED };
    }
    const computed = this.computeCommitment(vote, salt);
    if (!commitment.equals(computed)) {
      return { ok: false, value: ERR_INVALID_COMMITMENT };
    }
    if (!config.candidates.includes(vote)) {
      return { ok: false, value: ERR_INVALID_VOTE };
    }
    if (salt.length !== 32) {
      return { ok: false, value: ERR_INVALID_SALT };
    }
    this.state.revealedVotes.set(key, {
      vote,
      salt,
      timestamp: current,
      verified: true,
    });
    return { ok: true, value: true };
  }

  challengeVote(electionId: bigint, voter: string): Result<bigint> {
    const configStr = electionId.toString();
    const config = this.state.electionConfig.get(configStr);
    if (!config) {
      return { ok: false, value: ERR_INVALID_ELECTION };
    }
    const current = this.blockHeight;
    if (current > config.challengeEnd) {
      return { ok: false, value: ERR_CHALLENGE_PERIOD };
    }
    const key = `${electionId}-${voter}`;
    const revealed = this.state.revealedVotes.get(key);
    if (!revealed) {
      return { ok: false, value: ERR_NOT_REVEALED };
    }
    if (revealed.verified) {
      return { ok: false, value: ERR_VOTE_NOT_VALID };
    }
    const nextId = this.state.nextChallengeId;
    const challengeKey = nextId.toString();
    if (this.state.challenges.has(challengeKey)) {
      return { ok: false, value: ERR_CHALLENGE_ALREADY };
    }
    this.state.challenges.set(challengeKey, {
      electionId,
      challenger: this.caller,
      voter,
      challengeTimestamp: current,
      resolved: false,
      resolution: false,
    });
    this.state.challengeFees.set(challengeKey, this.caller);
    this.state.nextChallengeId += 1n;
    return { ok: true, value: nextId };
  }

  resolveChallenge(challengeId: bigint, valid: boolean): Result<boolean> {
    const challengeKey = challengeId.toString();
    const challenge = this.state.challenges.get(challengeKey);
    if (!challenge) {
      return { ok: false, value: ERR_INVALID_CHALLENGE };
    }
    if (this.caller !== this.state.admin) {
      return { ok: false, value: ERR_RESOLVE_UNAUTHORIZED };
    }
    if (challenge.resolved) {
      return { ok: false, value: ERR_ALREADY_CHALLENGED };
    }
    this.state.challenges.set(challengeKey, {
      ...challenge,
      resolved: true,
      resolution: valid,
    });
    const voterKey = `${challenge.electionId}-${challenge.voter}`;
    if (valid) {
      const revealed = this.state.revealedVotes.get(voterKey);
      if (revealed) {
        this.state.revealedVotes.set(voterKey, { ...revealed, verified: true });
      }
    } else {
      this.state.revealedVotes.delete(voterKey);
    }
    return { ok: true, value: true };
  }

  withdrawChallengeFee(challengeId: bigint): Result<boolean> {
    const challengeKey = challengeId.toString();
    const challenge = this.state.challenges.get(challengeKey);
    if (!challenge) {
      return { ok: false, value: ERR_INVALID_CHALLENGE };
    }
    if (this.caller !== challenge.challenger) {
      return { ok: false, value: ERR_INVALID_WITHDRAW };
    }
    if (!challenge.resolved) {
      return { ok: false, value: ERR_CHALLENGE_PERIOD };
    }
    if (!challenge.resolution) {
      return { ok: false, value: ERR_INVALID_WITHDRAW };
    }
    return { ok: true, value: true };
  }

  batchVerifyVotes(electionId: bigint, voters: string[]): Result<bigint> {
    if (this.caller !== this.state.admin) {
      return { ok: false, value: ERR_RESOLVE_UNAUTHORIZED };
    }
    let count = 0n;
    for (const voter of voters) {
      const key = `${electionId}-${voter}`;
      const revealed = this.state.revealedVotes.get(key);
      const commitment = this.state.commitments.get(key);
      if (revealed && commitment) {
        const computed = this.computeCommitment(revealed.vote, revealed.salt);
        if (commitment.equals(computed)) {
          this.state.revealedVotes.set(key, { ...revealed, verified: true });
          count += 1n;
        }
      }
    }
    return { ok: true, value: count };
  }

  getRevealedVote(electionId: bigint, voter: string): RevealedVote | null {
    return this.state.revealedVotes.get(`${electionId}-${voter}`) || null;
  }

  getCommitment(electionId: bigint, voter: string): Buffer | null {
    return this.state.commitments.get(`${electionId}-${voter}`) || null;
  }

  getChallenge(challengeId: bigint): Challenge | null {
    return this.state.challenges.get(challengeId.toString()) || null;
  }

  getElectionConfig(electionId: bigint): ElectionConfig | null {
    return this.state.electionConfig.get(electionId.toString()) || null;
  }
}

describe("VoteRevealer", () => {
  let contract: VoteRevealerMock;

  beforeEach(() => {
    contract = new VoteRevealerMock();
    contract.reset();
    contract.caller = "ST1ADMIN";
    contract.initElectionConfig(BigInt(1), ["SP1CAND1", "SP1CAND2"], BigInt(10), BigInt(20), BigInt(30));
    contract.blockHeight = BigInt(25);
    contract.caller = "ST1VOTER";
  });

  it("initializes election config successfully", () => {
    contract.caller = contract.state.admin;
    const result = contract.initElectionConfig(BigInt(2), ["SP2CAND1"], BigInt(5), BigInt(15), BigInt(25));
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const config = contract.getElectionConfig(BigInt(2));
    expect(config?.candidates).toEqual(["SP2CAND1"]);
    expect(config?.startBlock).toEqual(BigInt(5));
  });

  it("commits vote successfully", () => {
    const commitment = Buffer.from("deadbeef", "hex").slice(0, 20);
    const result = contract.commitVote(BigInt(1), commitment);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const stored = contract.getCommitment(BigInt(1), "ST1VOTER");
    expect(stored?.equals(commitment)).toBe(true);
  });

  it("rejects duplicate commit", () => {
    const commitment = Buffer.from("deadbeef", "hex").slice(0, 20);
    contract.commitVote(BigInt(1), commitment);
    const result = contract.commitVote(BigInt(1), commitment);
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_DUPLICATE_REVEAL);
  });

  it("reveals vote successfully", () => {
    const vote = "SP1CAND1";
    const salt = Buffer.from("salt1234567890123456789012345678", "utf8");
    const commitment = contract.computeCommitment(vote, salt);
    contract.commitVote(BigInt(1), commitment);
    contract.blockHeight = BigInt(25);
    const result = contract.revealVote(BigInt(1), vote, salt);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const revealed = contract.getRevealedVote(BigInt(1), "ST1VOTER");
    expect(revealed?.vote).toBe(vote);
    expect(revealed?.salt.equals(salt)).toBe(true);
    expect(revealed?.verified).toBe(true);
  });

  it("rejects reveal outside period", () => {
    contract.blockHeight = BigInt(35);
    const result = contract.revealVote(BigInt(1), "SP1CAND1", Buffer.alloc(32));
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_REVEAL_PERIOD);
  });

  it("rejects invalid commitment on reveal", () => {
    contract.commitVote(BigInt(1), Buffer.from("invalid", "hex").slice(0, 20));
    const result = contract.revealVote(BigInt(1), "SP1CAND1", Buffer.alloc(32));
    expect(result.ok).toBe(false);
    expect(result.value).toBe(ERR_INVALID_COMMITMENT);
  });

  it("challenges vote successfully", () => {
    const vote = "SP1CAND1";
    const salt = Buffer.from("salt1234567890123456789012345678", "utf8");
    const commitment = contract.computeCommitment(vote, salt);
    contract.caller = "ST1VOTER";
    contract.commitVote(BigInt(1), commitment);
    contract.revealVote(BigInt(1), vote, salt);
    const key = "1-ST1VOTER";
    contract.state.revealedVotes.get(key)!.verified = false;
    contract.caller = "ST1CHALLENGER";
    const result = contract.challengeVote(BigInt(1), "ST1VOTER");
    expect(result.ok).toBe(true);
    expect(result.value).toBe(BigInt(0));
    const challenge = contract.getChallenge(BigInt(0));
    expect(challenge?.challenger).toBe("ST1CHALLENGER");
    expect(challenge?.voter).toBe("ST1VOTER");
  });

  it("resolves challenge as valid", () => {
    const vote = "SP1CAND1";
    const salt = Buffer.from("salt1234567890123456789012345678", "utf8");
    const commitment = contract.computeCommitment(vote, salt);
    contract.caller = "ST1VOTER";
    contract.commitVote(BigInt(1), commitment);
    contract.revealVote(BigInt(1), vote, salt);
    const key = "1-ST1VOTER";
    contract.state.revealedVotes.get(key)!.verified = false;
    contract.caller = "ST1CHALLENGER";
    contract.challengeVote(BigInt(1), "ST1VOTER");
    contract.caller = "ST1ADMIN";
    const result = contract.resolveChallenge(BigInt(0), true);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const challenge = contract.getChallenge(BigInt(0));
    expect(challenge?.resolved).toBe(true);
    expect(challenge?.resolution).toBe(true);
    const revealed = contract.getRevealedVote(BigInt(1), "ST1VOTER");
    expect(revealed?.verified).toBe(true);
  });

  it("resolves challenge as invalid", () => {
    const vote = "SP1CAND1";
    const salt = Buffer.from("salt1234567890123456789012345678", "utf8");
    const commitment = contract.computeCommitment(vote, salt);
    contract.caller = "ST1VOTER";
    contract.commitVote(BigInt(1), commitment);
    contract.revealVote(BigInt(1), vote, salt);
    const key = "1-ST1VOTER";
    contract.state.revealedVotes.get(key)!.verified = false;
    contract.caller = "ST1CHALLENGER";
    contract.challengeVote(BigInt(1), "ST1VOTER");
    contract.caller = "ST1ADMIN";
    const result = contract.resolveChallenge(BigInt(0), false);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    const revealed = contract.getRevealedVote(BigInt(1), "ST1VOTER");
    expect(revealed).toBeNull();
  });

  it("withdraws challenge fee successfully", () => {
    const vote = "SP1CAND1";
    const salt = Buffer.from("salt1234567890123456789012345678", "utf8");
    const commitment = contract.computeCommitment(vote, salt);
    contract.caller = "ST1VOTER";
    contract.commitVote(BigInt(1), commitment);
    contract.revealVote(BigInt(1), vote, salt);
    const key = "1-ST1VOTER";
    contract.state.revealedVotes.get(key)!.verified = false;
    contract.caller = "ST1CHALLENGER";
    contract.challengeVote(BigInt(1), "ST1VOTER");
    contract.caller = "ST1ADMIN";
    contract.resolveChallenge(BigInt(0), true);
    contract.caller = "ST1CHALLENGER";
    const result = contract.withdrawChallengeFee(BigInt(0));
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
  });

  it("batch verifies votes successfully", () => {
    const voters = ["ST1VOTER1", "ST1VOTER2"];
    const votes = ["SP1CAND1", "SP1CAND2"];
    const salts = [
      Buffer.from("salt1234567890123456789012345678", "utf8"),
      Buffer.from("salt2234567890123456789012345678", "utf8"),
    ];
    voters.forEach((v, i) => {
      contract.caller = v;
      const commitment = contract.computeCommitment(votes[i], salts[i]);
      contract.commitVote(BigInt(1), commitment);
      contract.revealVote(BigInt(1), votes[i], salts[i]);
    });
    contract.caller = "ST1ADMIN";
    const result = contract.batchVerifyVotes(BigInt(1), voters);
    expect(result.ok).toBe(true);
    expect(result.value).toBe(BigInt(2));
  });

  it("sets reveal fee successfully", () => {
    contract.caller = "ST1ADMIN";
    const result = contract.setRevealFee(BigInt(200));
    expect(result.ok).toBe(true);
    expect(result.value).toBe(true);
    expect(contract.state.revealFee).toBe(BigInt(200));
  });

  it("rejects set reveal fee unauthorized", () => {
    contract.caller = "ST1VOTER";
    const result = contract.setRevealFee(BigInt(200));
    expect(result.ok).toBe(false);
    expect(result.value).toBe(false);
  });
});