import type {
  ContractPaymentStatus,
  ContractWorkStatus,
  EscrowLedgerRecord,
  PaymentRecord,
} from "./payment";

export type JobCategory = 
  | "Web & App Development"
  | "UI/UX & Graphic Design"
  | "Digital Marketing & SEO"
  | "Video Editing & Animation"
  | "Bangla & English Content"
  | "Virtual Assistance & Data";

export interface Job {
  id: string;
  clientId?: string;
  title: string;
  titleBn?: string;
  clientName: string;
  clientLocation: string;
  clientRating: number;
  clientVerified: boolean;
  category: JobCategory;
  description: string;
  descriptionBn?: string;
  budgetBdt: number;
  budgetMinBdt?: number;
  budgetMaxBdt?: number;
  jobType: "Fixed Price" | "Milestone Based";
  experienceLevel: "Entry Level" | "Intermediate" | "Expert";
  skills: string[];
  proposalsCount: number;
  postedAt: string;
  deadlineDays: number;
  applicationDeadline?: string;
  deliveryDeadline?: string;
  additionalRequirements?: string;
  screeningQuestions?: string[];
  listingStatus?: string;
  status: "OPEN" | "IN_PROGRESS" | "COMPLETED";
}

export interface Freelancer {
  id: string;
  name: string;
  title: string;
  location: string;
  avatar: string;
  rating: number;
  reviewsCount: number;
  hourlyRateBdt: number;
  earnedBdt: number;
  isNidVerified: boolean;
  skills: string[];
  successRate: number;
  bio: string;
  available?: boolean;
  experienceLevel?: Job["experienceLevel"];
  portfolioUrls?: string[];
}

export interface BidMilestone {
  id: string;
  title: string;
  amountBdt: number;
  deliveryDays: number;
}

export interface JobBid {
  id: string;
  jobId: string;
  freelancerId: string;
  freelancerName: string;
  freelancerTitle: string;
  freelancerAvatar: string;
  freelancerRating: number;
  freelancerReviewsCount: number;
  isNidVerified: boolean;
  bidAmountBdt: number;
  platformFeeBdt: number;
  netEarnedBdt: number;
  deliveryDays: number;
  biddingType: "MILESTONES" | "PROJECT";
  milestones?: BidMilestone[];
  coverLetter: string;
  portfolioLinks?: string[];
  relevantSkills?: string[];
  screeningAnswers?: string[];
  payoutMethod: "BKASH" | "NAGAD" | "ROCKET" | "BANK";
  payoutAccount: string;
  submittedAt: string;
  status: "PENDING" | "SHORTLISTED" | "ACCEPTED" | "REJECTED" | "WITHDRAWN" | "EXPIRED";
}

export interface ProposalSubmission {
  jobId: string;
  freelancerName: string;
  freelancerTitle?: string;
  freelancerAvatar?: string;
  bidAmountBdt: number;
  platformFeeBdt: number;
  netEarnedBdt: number;
  deliveryDays: number;
  coverLetter: string;
  phone: string;
  biddingType?: "MILESTONES" | "PROJECT";
  milestones?: BidMilestone[];
  portfolioLinks?: string[];
  relevantSkills?: string[];
  screeningAnswers?: string[];
  payoutMethod?: "BKASH" | "NAGAD" | "ROCKET" | "BANK";
}

export type OrgSize = "JUST_ME" | "2_9" | "10_99" | "100_499" | "500_4999" | "5000_PLUS";

export interface ClientOrgDetails {
  companyName: string;
  website: string;
  orgSize: OrgSize | "";
  role: string;
}

export type OnboardingTaskStatus = "DONE" | "IN_PROGRESS" | "TODO";

export interface OnboardingTask {
  id: string;
  label: string;
  labelBn: string;
  description: string;
  descriptionBn: string;
  status: OnboardingTaskStatus;
  required: boolean;
  actionLabel: string;
  href: string;
}

export type ContractStage = "PENDING_ACCEPTANCE" | "ACTIVE" | "COMPLETED" | "DISPUTED" | "TERMINATED";

export type MilestoneStatus = 
  | "PENDING_FUNDING"
  | "LOCKED_IN_ESCROW"
  | "IN_PROGRESS"
  | "SUBMITTED"
  | "APPROVED_RELEASED"
  | "APPROVED_AND_RELEASED"
  | "REVISION_REQUESTED";

export interface MilestoneSubmission {
  id: string;
  milestoneId: string;
  title: string;
  notes: string;
  demoUrl?: string;
  fileNames: string[];
  submittedAt: string;
  revisionFeedback?: string;
}

export interface WorkspaceMilestone {
  id: string;
  order: number;
  title: string;
  description: string;
  amountBdt: number;
  dueDate: string;
  status: MilestoneStatus;
  submission?: MilestoneSubmission;
  deliverableNotes?: string;
  liveUrl?: string;
  fileNames?: string[];
  mfsTrxId?: string;
  releasedAt?: string;
}

export interface ContractActivity {
  id: string;
  timestamp: string;
  actor: string;
  actorRole: "CLIENT" | "FREELANCER" | "SYSTEM" | "ESCROW_GATEWAY";
  action: string;
  details: string;
  badgeType?: "ESCROW" | "SUBMISSION" | "PAYOUT" | "REVISION" | "INFO" | "APPROVAL";
  trxId?: string;
}

export interface WorkspaceContract {
  id: string;
  contractCode: string;
  jobId: string;
  proposalId?: string;
  agreement?: {
    version: number;
    clientAcceptedAt?: string;
    freelancerAcceptedAt?: string;
    terms: {
      title: string;
      scope: string;
      requirements: string;
      proposal: string;
      budgetBdt: number;
      billingMode: "SINGLE" | "MILESTONE";
      deliveryDays: number;
      deadline: string | null;
      milestones: { title: string; amountBdt: number; deliveryDays: number }[];
    };
  };
  title: string;
  titleBn?: string;
  category: JobCategory;
  client: {
    id?: string;
    userId?: string;
    name: string;
    company: string;
    location: string;
    avatar: string;
    rating: number;
    isVerified: boolean;
  };
  freelancer: {
    id?: string;
    userId?: string;
    name: string;
    title: string;
    avatar: string;
    rating: number;
    isNidVerified: boolean;
    phone: string;
    payoutMethod: "BKASH" | "NAGAD" | "ROCKET" | "BANK";
    payoutAccount: string;
  };
  totalBdt: number;
  platformFeePct: number;
  platformFeeAmount?: number;
  netEarningsBdt: number;
  escrowHeldBdt: number;
  fundedBdt?: number;
  releasedBdt: number;
  refundedBdt?: number;
  remainingBdt: number;
  paymentStatus?: ContractPaymentStatus;
  workStatus?: ContractWorkStatus;
  /** SINGLE = one escrow payment; MILESTONE = funded & released per milestone. */
  billingMode?: "SINGLE" | "MILESTONE";
  milestonePlanStatus?: string | null;
  fundedAt?: string | null;
  releasedAt?: string | null;
  refundedAt?: string | null;
  submissionNotes?: string | null;
  submissionDemoUrl?: string | null;
  submissionFiles?: string[];
  revisionFeedback?: string | null;
  escrowLedger?: EscrowLedgerRecord[];
  latestPayment?: PaymentRecord | null;
  startedAt: string;
  deadlineDate: string;
  stage: ContractStage;
  milestones: WorkspaceMilestone[];
  activityLogs: ContractActivity[];
}

export interface ContractAgreementChange {
  id: string;
  requester_role: "client" | "freelancer";
  base_version: number;
  previous_terms: NonNullable<WorkspaceContract["agreement"]>["terms"];
  proposed_terms: NonNullable<WorkspaceContract["agreement"]>["terms"];
  status: "pending" | "accepted" | "rejected" | "withdrawn";
  created_at: string;
  decided_at: string | null;
}

export interface DashboardContract {
  id: string;
  jobTitle: string;
  jobTitleBn: string;
  counterparty: string;
  counterpartyAvatar?: string;
  totalBdt: number;
  escrowHeldBdt: number;
  releasedBdt: number;
  stage: ContractStage;
  startedLabel: string;
  progressPct: number;
  nextMilestone: string;
  nextMilestoneDue: string;
}

export type TrackedProposalStatus =
  | "PENDING"
  | "SHORTLISTED"
  | "INTERVIEW"
  | "ACCEPTED"
  | "REJECTED"
  | "WITHDRAWN"
  | "EXPIRED";

export interface TrackedProposal {
  id: string;
  jobId: string;
  jobTitle: string;
  jobTitleBn: string;
  clientName: string;
  bidBdt: number;
  netBdt: number;
  submittedLabel: string;
  status: TrackedProposalStatus;
}

export type PayoutMethod = "BKASH" | "NAGAD" | "ROCKET" | "BANK" | "ESCROW" | "PLATFORM_FEE";

export interface WalletEntry {
  id: string;
  label: string;
  labelBn: string;
  method: PayoutMethod;
  amountBdt: number;
  status: "COMPLETED" | "PENDING" | "FAILED";
  createdLabel: string;
}

export interface DraftJob {
  id: string;
  title: string;
  titleBn: string;
  category: JobCategory;
  budgetBdt: number;
  updatedLabel: string;
  completionPct: number;
  proposalCount: number;
  listingStatus?: string;
  status: "DRAFT" | "PENDING_REVIEW" | "LIVE" | "EXPIRED";
}

export interface ResourceCardData {
  id: string;
  title: string;
  titleBn: string;
  body: string;
  bodyBn: string;
  icon: string;
  accentClass: string;
  iconClass: string;
}

export interface EmploymentEntry {
  id: string;
  company: string;
  title: string;
  start: string;
  end: string;
  description: string;
}

export interface EducationEntry {
  id: string;
  school: string;
  degree: string;
  field: string;
  start: string;
  end: string;
}

export interface LanguageEntry {
  id: string;
  name: string;
  proficiency: string;
}

export interface NavItem {
  id: string;
  label: string;
  labelBn: string;
  icon: string;
  href: string;
  badge?: number;
}

export type ManagedUserType = "client" | "freelancer" | "none";

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  isAdmin: boolean;
  type: ManagedUserType;
  joinedAt: string;
  joinedLabel: string;
}

export interface AdminOverview {
  totalUsers: number;
  clients: number;
  freelancers: number;
  admins: number;
  profilesMissing: number;
  totalProjects: number;
  openProjects: number;
  totalProposals: number;
  totalContracts: number;
}
