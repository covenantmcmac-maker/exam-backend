export type Role = 'student' | 'teacher' | 'admin';

export type ExamSource = 'teacher' | 'past';

export interface ExamPricing {
  entryFee: number;
  reviewFee: number;
  currency: string;
}

export interface AppConfig {
  currency: string;
  currencySymbol: string;
  defaultEntryFee: number;
  defaultReviewFee: number;
  paymentsConfigured: boolean;
  paymentsDevMode: boolean;
  paystackPublicKey: string;
  studentRegistrationFee: number;
  studentRegistrationFeeActive: boolean;
  applyRegistrationFeeToExistingStudents: boolean;
}

export interface AdminPlatformConfig {
  studentRegistrationFee: number;
  applyRegistrationFeeToExistingStudents: boolean;
  studentRegistrationFeeActivatedAt?: string | null;
}

export type PaymentPurpose = 'entry' | 'review' | 'registration';
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'expired';

export interface Payment {
  _id: string | null;
  student: User | string;
  exam: Exam | string | null;
  attempt?: ExamAttempt | string | null;
  purpose: PaymentPurpose;
  amount: number;
  currency: string;
  provider: 'paystack' | 'sandbox';
  reference: string | null;
  status: PaymentStatus;
  paidAt?: string;
  createdAt?: string;
}

export interface InitiatePaymentResult {
  message: string;
  payment: Payment;
  authorizationUrl: string | null;
  /** True when the server recognised the item as already settled. */
  paid?: boolean;
  devMode: boolean;
}

export interface VerifyPaymentResult {
  payment: Payment;
  paid: boolean;
}

/** A checkout that was opened but has not settled yet. */
export interface PendingPaymentInfo {
  reference: string;
  amount: number;
  currency: string;
  authorizationUrl: string | null;
}

/**
 * Reference-free payment lookup: "has this student paid for THIS item?".
 * Used to restore paid state after a refresh, when the Paystack reference is
 * no longer in the URL.
 */
export interface PaymentStatusResult {
  paid: boolean;
  payment: Payment | null;
  pending: PendingPaymentInfo | null;
}

/** One entry in the paid past-questions library. */
export interface PastExam {
  _id: string;
  title: string;
  description?: string;
  subject?: string;
  year?: number;
  source: ExamSource;
  creatorName?: string;
  questionCount: number;
  settings: {
    duration: number;
    totalMarks: number;
    passingMarks: number;
    maxAttempts: number;
    allowReview: boolean;
  };
  pricing: ExamPricing;
  purchasedEntry: boolean;
  completedCount: number;
  maxAttempts: number;
  attemptsLeft: number;
  unlimited?: boolean;
  inProgressAttempt: { _id: string } | null;
  startable: boolean;
  endsAt?: string | null;
}

export interface AdminPaymentsResult {
  payments: Payment[];
  totals: {
    totalRevenue: number;
    entryCount: number;
    reviewCount: number;
    registrationCount: number;
  };
}

export type AccessType = 'paid' | 'free';

export interface School {
  _id: string;
  name: string;
  isActive?: boolean;
  createdAt?: string;
}

export interface User {
  id?: string;
  _id?: string;
  name: string;
  email: string;
  role: Role;
  school?: School | string;
  matricNumber?: string;
  profileComplete?: boolean;
  /**
   * 'paid' (default) or 'free' when an admin waived this student's one-time
   * registration fee. Free access does NOT cover exam entry or answer review.
   */
  accessType?: AccessType;
  /** Subscription flag kept in sync with accessType by the admin endpoints. */
  isPaid?: boolean;
  mustChangePassword?: boolean;
  /** 'pending' until an admin approves a self-registered teacher. */
  teacherStatus?: 'pending' | 'approved';
  createdAt?: string;
}

export interface QuestionOption {
  _id?: string;
  text: string;
  isCorrect?: boolean;
}

export type QuestionType =
  | 'multiple-choice'
  | 'true-false'
  | 'short-answer'
  | 'essay'
  | 'fill-blank';

export interface Question {
  _id: string;
  questionText: string;
  questionType: QuestionType;
  options: QuestionOption[];
  correctAnswer?: string;
  points: number;
  difficulty: 'easy' | 'medium' | 'hard';
  subject?: string;
  category?: string;
  tags?: string[];
  explanation?: string;
  image?: string;
  createdAt?: string;
  // Past Questions feature
  isPastQuestion?: boolean;
  movedToPastAt?: string | null;
  pastQuestionYear?: number | null;
  pastQuestionSession?: string | null;
  pastQuestionExamType?: string | null;
  originalCreator?: { _id?: string; name?: string } | string | null;
  creator?: { _id?: string; name?: string } | string;
}

export interface PastQuestionsStats {
  overview: {
    total: number;
    subjects: string[];
    years: number[];
    subjectCount?: number;
  };
  bySubject: { _id: string; count: number }[];
  byYear: { _id: number; count: number }[];
}

export interface ExamSettings {
  duration: number;
  totalMarks: number;
  passingMarks: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  showResults: boolean;
  allowReview: boolean;
  maxAttempts: number;
  safeMode: boolean;
  startDate?: string | null;
  endDate?: string | null;
  isPublished: boolean;
}

export interface ExamQuestionRef {
  _id?: string;
  question: Question | string;
  points: number;
  order?: number;
}

export interface Exam {
  _id: string;
  title: string;
  description?: string;
  subject?: string;
  source?: ExamSource;
  year?: number;
  pricing?: ExamPricing;
  creator?: { _id?: string; name?: string } | string;
  questions: ExamQuestionRef[];
  settings: ExamSettings;
  accessCode?: string;
  salesCount?: number;
  totalRevenue?: number;
  createdAt?: string;
}

export interface AttemptAnswer {
  question: string;
  selectedOption?: number;
  textAnswer?: string;
  isCorrect?: boolean;
  pointsEarned?: number;
}

export interface SecurityViolations {
  count: number;
  autoSubmitted?: boolean;
  events?: { reason?: string; occurredAt?: string }[];
}

export interface ExamAttempt {
  _id: string;
  exam: Exam | string;
  student: User | string;
  answers?: AttemptAnswer[];
  score?: number;
  totalPoints?: number;
  percentage?: number;
  status: 'in-progress' | 'completed' | 'timed-out' | 'graded';
  startedAt: string;
  completedAt?: string;
  timeSpent?: number;
  securityViolations?: SecurityViolations;
  canReview?: boolean;
  resultsHidden?: boolean;
  /** Essay answers are still waiting for a teacher. */
  pendingReview?: boolean;
  hasWrittenAnswers?: boolean;
  stoppedAt?: string;
  stoppedByName?: string;
  stopReason?: string;
}

export interface QuestionStat {
  questionId: string;
  number: number;
  questionText: string;
  questionType: string;
  total: number;
  missed: number;
  skipped: number;
  unmarked: number;
  missedPercent: number;
  averagePercent: number;
  options: { text: string; isCorrect: boolean; count: number }[];
}

export interface MarkingSheet {
  attemptId: string;
  examTitle: string;
  studentName: string;
  score: number;
  totalPoints: number;
  questions: {
    questionId: string;
    questionText: string;
    questionType: string;
    modelAnswer: string;
    textAnswer: string;
    maxPoints: number;
    pointsEarned: number;
    marked: boolean;
  }[];
}

export interface SubmitResult {
  pendingReview?: boolean;
  message: string;
  showResults: boolean;
  allowReview?: boolean;
  attemptId?: string;
  score?: number;
  totalPoints?: number;
  percentage?: string;
  timeSpent?: number;
  passed?: boolean;
}

export interface SecurityFlagResult {
  message: string;
  warningCount: number;
  warningsRemaining: number;
  autoSubmitted: boolean;
  result?: SubmitResult;
}

export interface ReviewQuestion {
  order: number;
  questionId: string;
  questionText: string;
  questionType: QuestionType;
  points: number;
  options: QuestionOption[];
  selectedOption?: number;
  textAnswer?: string;
  isCorrect?: boolean;
  pointsEarned?: number;
  correctOptionIndex?: number;
  correctAnswer?: string;
  explanation?: string;
}

export interface ExamReview {
  pendingReview?: boolean;
  attemptId: string;
  exam: Pick<Exam, '_id' | 'title' | 'subject'> & {
    settings: Pick<ExamSettings, 'showResults' | 'allowReview' | 'passingMarks' | 'totalMarks'>;
  };
  score?: number;
  totalPoints?: number;
  percentage?: number;
  passed?: boolean;
  timeSpent?: number;
  completedAt?: string;
  questions: ReviewQuestion[];
}

export interface ExamStats {
  totalAttempts: number;
  completed: number;
  inProgress: number;
  averageScore: number;
  highestScore: number;
  lowestScore: number;
  passRate: number;
  awaitingMarking?: number;
}

export interface AdminStats {
  totalUsers: number;
  totalTeachers: number;
  totalStudents: number;
  totalAdmins: number;
  totalExams: number;
  totalSchools?: number;
  totalQuestions: number;
  totalAttempts: number;
  completedAttempts: number;
  registration?: {
    studentRegistrationFee: number;
    applyRegistrationFeeToExistingStudents: boolean;
    studentRegistrationFeeActivatedAt?: string | null;
  };
  payments: {
    total: number;
    entryCount: number;
    reviewCount: number;
    registrationCount: number;
    totalRevenue: number;
    entryRevenue: number;
    reviewRevenue: number;
    registrationRevenue: number;
    currency: string;
  };
}

export type SocialKey = 'instagram' | 'facebook' | 'tiktok' | 'x' | 'telegram' | 'website';
export type SocialLinks = Partial<Record<SocialKey, string>>;

export interface Business {
  _id: string;
  name: string;
  description: string;
  category: string;
  whatsapp: string;
  links?: SocialLinks;
  featured: boolean;
  photoPath: string | null;
  /** Admin only. */
  isActive?: boolean;
  expiresAt?: string;
  views?: number;
  taps?: number;
}

export interface BusinessInput {
  name?: string;
  description?: string;
  category?: string;
  whatsapp?: string;
  links?: SocialLinks;
  featured?: boolean;
  photo?: string;
  isActive?: boolean;
  months?: number;
  renewMonths?: number;
}

export interface LiveAttempt {
  attemptId: string;
  examTitle: string;
  studentName: string;
  matricNumber: string;
  startedAt: string;
  endsAt: string;
  overdue: boolean;
  online: boolean;
  total: number;
  answered: number;
  warnings: number;
}

export interface OnlineUser {
  _id: string;
  name: string;
  role: string;
  matricNumber: string;
  school: string;
}

export interface QuizQuestion {
  text: string;
  options: { id: number; text: string }[];
}

export interface QuizToday {
  available: boolean;
  started: boolean;
  done: boolean;
  score: number | null;
  total: number;
  streak: number;
  previous: {
    day: number;
    score: number;
    questions: { text: string; correct: string; yours: string | null; explanation: string }[];
  } | null;
}

export interface LeaderboardRow {
  rank: number;
  name: string;
  school: string;
  points: number;
  me: boolean;
  email?: string;
  matricNumber?: string;
}

export interface Leaderboard {
  from: number;
  to: number;
  startsOn: number | null;
  players: number;
  rows: LeaderboardRow[];
  mine: LeaderboardRow | null;
  eligibleQuestions?: number;
}
