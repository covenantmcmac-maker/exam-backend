import { request, uploadFile } from './client';
import type { UploadableFile } from './client';
import type {
  AccessType,
  AdminPaymentsResult,
  AdminPlatformConfig,
  AdminStats,
  AppConfig,
  Exam,
  ExamAttempt,
  ExamPricing,
  ExamReview,
  ExamStats,
  InitiatePaymentResult,
  PastExam,
  Payment,
  PaymentPurpose,
  PaymentStatusResult,
  Question,
  Role,
  SubmitResult,
  User,
  VerifyPaymentResult,
} from './types';

/* ------------------------------------------------------------------ auth */

interface AuthResponse {
  message: string;
  token: string;
  user: User;
}

export const authApi = {
  login: (email: string, password: string) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    }),

  register: (name: string, email: string, password: string, role: Role = 'student') =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: { name, email, password, role },
      auth: false,
    }),

  me: () => request<{ user: User }>('/api/auth/me'),

  guestRegister: (name: string, email: string, examCode: string) =>
    request<AuthResponse & { examId: string }>('/api/auth/guest-register', {
      method: 'POST',
      body: { name, email, examCode },
      auth: false,
    }),
};

/* ----------------------------------------------------------------- exams */

export const examsApi = {
  create: (payload: Partial<Exam>) =>
    request<{ message: string; exam: Exam; accessCode: string }>('/api/exams', {
      method: 'POST',
      body: payload,
    }),

  myExams: () => request<Exam[]>('/api/exams/my-exams'),

  join: (accessCode: string) =>
    request<{ message: string; exam: Exam }>('/api/exams/join', {
      method: 'POST',
      body: { accessCode },
    }),

  joinPublic: (accessCode: string) =>
    request<{ message: string; exam: Exam }>('/api/exams/join-public', {
      method: 'POST',
      body: { accessCode },
      auth: false,
    }),

  stats: (id: string) =>
    request<{ exam: Exam; attempts: ExamAttempt[]; stats: ExamStats }>(
      `/api/exams/${id}/stats`
    ),

  take: (id: string) => request<Exam>(`/api/exams/${id}/take`),

  forEdit: (id: string) => request<Exam>(`/api/exams/${id}/edit`),

  publish: (id: string, isPublished: boolean) =>
    request<{ message: string; exam: Exam }>(`/api/exams/${id}/publish`, {
      method: 'PATCH',
      body: { isPublished },
    }),

  update: (id: string, payload: Partial<Exam>) =>
    request<{ message: string; exam: Exam }>(`/api/exams/${id}`, {
      method: 'PUT',
      body: payload,
    }),

  remove: (id: string) =>
    request<{ message: string }>(`/api/exams/${id}`, { method: 'DELETE' }),

  /* ------------------------------------------------ past-question papers */

  /** The paid past-questions library, with this student's purchase state. */
  past: () => request<{ exams: PastExam[] }>('/api/exams/past'),

  /** Papers the signed-in teacher has listed for sale. */
  myPast: () => request<(Exam & { salesCount: number; totalRevenue: number })[]>('/api/exams/my-past'),

  sellAsPast: (
    id: string,
    payload: { entryFee: number; reviewFee?: number; year?: number; description?: string }
  ) =>
    request<{ message: string; exam: Exam }>(`/api/exams/${id}/sell-as-past`, {
      method: 'POST',
      body: payload,
    }),

  unlistPast: (id: string) =>
    request<{ message: string; exam: Exam }>(`/api/exams/${id}/unlist-past`, { method: 'POST' }),

  updatePricing: (id: string, pricing: Partial<ExamPricing>) =>
    request<{ message: string; exam: Exam }>(`/api/exams/${id}/pricing`, {
      method: 'PATCH',
      body: pricing,
    }),
};

/* ------------------------------------------------------------- questions */

export const questionsApi = {
  list: (params: { subject?: string; difficulty?: string; type?: string } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.append(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ questions: Question[]; total: number; pages: number }>(
      `/api/questions${suffix}`
    );
  },

  create: (payload: Partial<Question>) =>
    request<Question>('/api/questions', { method: 'POST', body: payload }),

  update: (id: string, payload: Partial<Question>) =>
    request<Question>(`/api/questions/${id}`, { method: 'PUT', body: payload }),

  remove: (id: string) =>
    request<{ message: string }>(`/api/questions/${id}`, { method: 'DELETE' }),

  bulkDelete: (questionIds: string[]) =>
    request<{ message: string; deletedCount: number }>('/api/questions/bulk-delete', {
      method: 'POST',
      body: { questionIds },
    }),

  bulkUpload: (file: UploadableFile) =>
    uploadFile<{ message: string; count: number }>('/api/questions/bulk-upload', file),
};

/* -------------------------------------------------------------- attempts */

export const attemptsApi = {
  start: (examId: string) =>
    request<{ message: string; attempt: ExamAttempt }>('/api/attempts/start', {
      method: 'POST',
      body: { examId },
    }),

  saveAnswer: (
    attemptId: string,
    payload: { questionId: string; selectedOption?: number; textAnswer?: string }
  ) =>
    request<{ message: string }>(`/api/attempts/${attemptId}/answer`, {
      method: 'PATCH',
      body: payload,
    }),

  // Batch flush: sends ALL current answers in one request. Used on a timer and
  // right before submit so we don't fire a separate DB write per question —
  // that write storm is what overwhelms a free/shared Atlas tier at scale.
  saveAnswers: (
    attemptId: string,
    answers: { questionId: string; selectedOption?: number; textAnswer?: string }[]
  ) =>
    request<{ message: string }>(`/api/attempts/${attemptId}/answers`, {
      method: 'PATCH',
      body: { answers },
    }),

  submit: (attemptId: string) =>
    request<SubmitResult>(`/api/attempts/${attemptId}/submit`, { method: 'POST' }),

  myAttempts: () => request<ExamAttempt[]>('/api/attempts/my-attempts'),

  /** Answer review for a completed attempt (may require the review fee). */
  review: (attemptId: string) =>
    request<ExamReview>(`/api/attempts/${attemptId}/review`),

  grade: (attemptId: string, grades: { questionId: string; pointsEarned: number }[]) =>
    request<{ message: string; attempt: ExamAttempt }>(`/api/attempts/${attemptId}/grade`, {
      method: 'PATCH',
      body: { grades },
    }),

  remove: (attemptId: string) =>
    request<{ message: string }>(`/api/attempts/${attemptId}`, { method: 'DELETE' }),
};

/* ----------------------------------------------------------------- admin */

/* --------------------------------------------------------------- config */

export const configApi = {
  get: () => request<AppConfig>('/api/config', { auth: false }),
};

/* ------------------------------------------------------------- payments */

export const paymentsApi = {
  initiate: (payload: {
    examId?: string;
    purpose: PaymentPurpose;
    attemptId?: string;
    paymentToken?: string;
  }) =>
    request<InitiatePaymentResult>('/api/payments/initiate', {
      method: 'POST',
      body: payload,
      auth: payload.purpose !== 'registration' || !payload.paymentToken,
    }),

  /**
   * Reference-free recovery: ask whether THIS item is already paid for.
   *
   * Survives a page refresh and a return from Paystack that lost its
   * ?reference, because it is keyed on what is being bought rather than on
   * the transaction id. The server reconciles any pending charge against
   * Paystack before answering.
   */
  status: (params: {
    purpose: PaymentPurpose;
    examId?: string;
    attemptId?: string;
    paymentToken?: string;
  }) => {
    const qs = new URLSearchParams({ purpose: params.purpose });
    if (params.examId) qs.append('examId', params.examId);
    if (params.attemptId) qs.append('attemptId', params.attemptId);
    if (params.paymentToken) qs.append('paymentToken', params.paymentToken);
    return request<PaymentStatusResult>(`/api/payments/status?${qs.toString()}`, {
      auth: !params.paymentToken,
    });
  },

  /** Confirm payment after returning from the Paystack checkout. */
  verify: (reference: string, paymentToken?: string) => {
    const suffix = paymentToken
      ? `?${new URLSearchParams({ paymentToken }).toString()}`
      : '';
    return request<VerifyPaymentResult>(`/api/payments/${reference}/verify${suffix}`, {
      auth: !paymentToken,
    });
  },

  /** Sandbox-only: marks a pending payment paid when no gateway is configured. */
  devComplete: (reference: string, paymentToken?: string) =>
    request<{ message: string; payment: Payment }>(
      `/api/payments/${reference}/dev-complete`,
      {
        method: 'POST',
        body: paymentToken ? { paymentToken } : undefined,
        auth: !paymentToken,
      }
    ),

  myPayments: () => request<Payment[]>('/api/payments/my-payments'),
};

export const adminApi = {
  stats: () => request<AdminStats>('/api/admin/stats'),

  users: (params: { role?: string; search?: string } = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v) qs.append(k, v);
    });
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<{ users: User[]; total: number; pages: number }>(
      `/api/admin/users${suffix}`
    );
  },

  changeRole: (id: string, role: Role) =>
    request<{ message: string; user: User }>(`/api/admin/users/${id}/role`, {
      method: 'PATCH',
      body: { role },
    }),

  setAccess: (id: string, accessType: AccessType) =>
    request<{ message: string; user: User }>(`/api/admin/users/${id}/access`, {
      method: 'PATCH',
      body: { accessType },
    }),

  removeUser: (id: string) =>
    request<{ message: string }>(`/api/admin/users/${id}`, { method: 'DELETE' }),

  exams: () => request<Exam[]>('/api/admin/exams'),

  removeExam: (id: string) =>
    request<{ message: string }>(`/api/admin/exams/${id}`, { method: 'DELETE' }),

  attempts: () => request<ExamAttempt[]>('/api/admin/attempts'),

  /** Revenue + every payment record (most recent 200). */
  payments: () => request<AdminPaymentsResult>('/api/admin/payments'),

  /** Platform-wide registration fee settings. */
  getConfig: () => request<AdminPlatformConfig>('/api/admin/config'),

  updateConfig: (updates: Partial<AdminPlatformConfig>) =>
    request<{ message: string; config: AdminPlatformConfig }>('/api/admin/config', {
      method: 'PATCH',
      body: updates,
    }),

  removeAttempt: (id: string) =>
    request<{ message: string }>(`/api/admin/attempts/${id}`, { method: 'DELETE' }),
};
