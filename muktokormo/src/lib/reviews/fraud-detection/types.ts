/** Shared types for the bidirectional fuzzy review-fraud detector. */

export type ReviewDirection = "client_to_freelancer" | "freelancer_to_client";
export type FraudClassification = "likely_genuine" | "suspicious" | "high_risk";
export type FuzzySet = "low" | "medium" | "high";
export type OutputSet = "genuine" | "suspicious" | "high_risk";
export type FisStage = "FIS1" | "FIS2" | "FIS3";

export type VerificationStatus = "pending_review" | "verified_genuine" | "confirmed_fraud" | "dismissed";
export type AdminDecision = "approve" | "hide_review" | "flag_account" | "override_genuine";

/** The six normalised inputs, 0–100, higher = more suspicious. */
export interface FraudFeatures {
  textSimilarity: number;
  reviewFrequency: number;
  accountAgeRisk: number;
  transactionAuthenticityRisk: number;
  reciprocalBehavior: number;
  ratingAnomaly: number;
}

export interface ActivatedRule {
  ruleId: string;
  stage: FisStage;
  description: string;
  firingStrength: number;
  outputSet: OutputSet;
}

export interface FisResult {
  contentTransactionRisk: number;
  behavioralRisk: number;
  fraudScore: number;
  classification: FraudClassification;
  activatedRules: ActivatedRule[];
}

/** A past or current review, as seen by the feature extractor. */
export interface HistoricalReview {
  id: string;
  contractId: string;
  reviewerUserId: string;
  revieweeUserId: string;
  rating: number;
  text: string;
  createdAt: string;
}

/** Everything the extractor needs, loaded from platform records (never from the review form). */
export interface FraudContext {
  review: HistoricalReview & { direction: ReviewDirection };
  reviewerCreatedAt: string | null;
  transaction: {
    contractFound: boolean;
    reviewerIsParty: boolean;
    revieweeIsParty: boolean;
    awarded: boolean;
    completed: boolean;
    paymentStatus: string | null;
    totalAmount: number;
    releasedAmount: number;
    startedAt: string | null;
    releasedAt: string | null;
  };
  /** Other reviews written by the reviewer (any direction). */
  reviewerReviews: HistoricalReview[];
  /** Other reviews received by the reviewed user. */
  revieweeReviews: HistoricalReview[];
  /** Reviews exchanged between the two users in either direction, including this one. */
  pairReviews: HistoricalReview[];
  /** Contracts between the two users in either role arrangement. */
  pairContracts: number;
}

/** Raw measurements behind each score, kept for explanations. */
export interface FeatureEvidence {
  maxSimilarity: { score: number; againstReviewId: string | null; source: "reviewer" | "reviewee" | null };
  reviewCounts: { last24h: number; last7d: number; last30d: number };
  accountAgeDays: number | null;
  transactionChecks: { check: string; passed: boolean; effect: number }[];
  reciprocity: { pairContracts: number; mutualExchanges: number; mutualTopRated: number; medianGapDays: number | null };
  rating: { reviewerReviewCount: number; reviewerExtremeShare: number; revieweeBurst72h: number; deviationFromReviewee: number | null };
}

export interface FraudAnalysis extends FisResult {
  direction: ReviewDirection;
  features: FraudFeatures;
  evidence: FeatureEvidence;
  reasons: string[];
  engineVersion: string;
}
