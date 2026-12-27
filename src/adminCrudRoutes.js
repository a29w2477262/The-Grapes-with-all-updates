import express from 'express';
import {
  db,
  persistCmsState,
  appendAuditLog,
  findUserById
} from './db.js';
import {
  sanitizeText,
  hashPassword,
  verifySameOriginMutation,
  safePositiveInt
} from './security.js';
import {
  requireAdminPermission,
  hasAdminPermission
} from './rbacMiddleware.js';
import { broadcastCampaignUpdate } from './realtimeHub.js';

const router = express.Router();

const FORBIDDEN_INPUT_KEYS = new Set([
  '__proto__', 'prototype', 'constructor',
  'password_hash', 'doc_number_hash', 'api_key_hash', 'secret_hash', 'salt',
  'reset_token_hash', 'token_hash'
]);

const GLOBAL_HIDDEN_KEYS = new Set([
  'password_hash', 'doc_number_hash', 'api_key_hash', 'secret_hash',
  'reset_token_hash', 'token_hash', 'salt'
]);

// Allowlisted business collections for full Admin CRUD.
// Security/immutable tables (audit_logs, schema_migrations, password_resets, refresh_tokens, api_keys, otp_challenges) are intentionally excluded.
const CRUD_COLLECTIONS = {
  users: {
    label: 'Registrations & Users',
    group: 'Registrations & People',
    idField: 'id',
    counterKey: 'user',
    rbac: 'users',
    superAdminOnlyDelete: true,
    realtimeEvent: 'users:updated',
    summaryFields: ['id', 'static_id', 'full_name', 'email', 'phone', 'role', 'status', 'city', 'country', 'credit_balance'],
    readonlyFields: ['id', 'created_at', 'updated_at', 'password_hash'],
    requiredFields: ['full_name', 'email', 'role'],
    enums: {
      role: ['STUDENT', 'AGENT', 'FACULTY', 'TEACHER', 'ADMIN'],
      status: ['PENDING_REVIEW', 'APPROVED', 'ACTIVE', 'REJECTED', 'SUSPENDED', 'HOLD'],
      gender: ['Male', 'Female', 'Other'],
      hold_status: ['NONE', 'BILLING_HOLD', 'RISK_HOLD', 'DISCIPLINARY_HOLD', 'MANUAL_HOLD']
    },
    extraEditableFields: ['new_password'],
    defaults: { role: 'STUDENT', status: 'PENDING_REVIEW', gender: 'Male', credit_balance: 0, service_credits: 0, prepaid_fee_pkr: 0, hold_status: 'NONE', two_factor_enabled: false, is_minor: false }
  },
  enrollments: {
    label: 'Course Enrollments',
    group: 'Registrations & People',
    idField: 'id',
    counterKey: 'enrollment',
    rbac: 'students',
    realtimeEvent: 'enrollment:updated',
    summaryFields: ['id', 'student_id', 'course_id', 'package_id', 'study_mode', 'shift_slot', 'status', 'enrolled_at'],
    readonlyFields: ['id', 'enrolled_at'],
    requiredFields: ['student_id', 'course_id', 'package_id'],
    enums: {
      study_mode: ['ONLINE', 'PHYSICAL'],
      shift_slot: ['DAY', 'NIGHT', 'EVENING'],
      status: ['PENDING_FEE', 'ACTIVE', 'PAUSED', 'COMPLETED', 'CANCELLED', 'DROPPED']
    },
    defaults: { study_mode: 'ONLINE', shift_slot: 'DAY', status: 'PENDING_FEE' }
  },
  identity_documents: {
    label: 'Identity Documents',
    group: 'Registrations & People',
    idField: 'id',
    counterKey: 'doc',
    rbac: 'students',
    summaryFields: ['id', 'user_id', 'doc_type', 'photo_name', 'front_name', 'back_name', 'duplicate_flag', 'verified_at'],
    readonlyFields: ['id', 'doc_number_hash', 'created_at'],
    enums: {
      doc_type: ['CNIC', 'BAY_FORM', 'PASSPORT']
    },
    defaults: { doc_type: 'CNIC', duplicate_flag: 0 }
  },
  agent_profiles: {
    label: 'Agent Profiles',
    group: 'Registrations & People',
    idField: 'user_id',
    rbac: 'agents',
    summaryFields: ['user_id', 'outreach_focus', 'bank_provider', 'account_title', 'iban_or_wallet', 'branch_city', 'bank_verified', 'custom_commission_pct', 'custom_monthly_target'],
    readonlyFields: ['updated_at'],
    requiredFields: ['user_id'],
    defaults: { bank_verified: 0 }
  },
  faculty_directory: {
    label: 'Faculty / Teachers',
    group: 'Registrations & People',
    idField: 'id',
    counterKey: 'faculty',
    rbac: 'teachers',
    summaryFields: ['id', 'full_name', 'specialty', 'contact_phone', 'rating', 'review_count', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['full_name'],
    defaults: { rating: 4.9, review_count: 0, is_active: true }
  },
  courses: {
    label: 'Courses',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'course',
    rbac: 'courses',
    realtimeEvent: 'course:updated',
    summaryFields: ['id', 'slug', 'title', 'category', 'category_label', 'base_fee_pkr', 'rating', 'review_count', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['title', 'category'],
    defaults: { is_active: true, rating: 4.9, review_count: 0, show_stars: 1, icon_name: 'school' }
  },
  course_packages: {
    label: 'Course Packages / Pricing Tiers',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'package',
    rbac: 'courses',
    realtimeEvent: 'course:updated',
    summaryFields: ['id', 'course_id', 'tier_name', 'fee_pkr', 'duration_summary', 'is_featured', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['course_id', 'tier_name', 'fee_pkr'],
    defaults: { is_featured: false, is_active: true, features: [] }
  },
  course_reviews: {
    label: 'Course Reviews',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'review',
    rbac: 'courses',
    summaryFields: ['id', 'course_id', 'student_id', 'rating', 'review_text', 'is_published', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    requiredFields: ['course_id', 'rating'],
    defaults: { rating: 5, is_published: true }
  },
  lectures: {
    label: 'Lectures & Videos',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'lecture',
    rbac: 'lectures',
    summaryFields: ['id', 'course_id', 'batch_label', 'title', 'video_path', 'watch_enabled', 'download_enabled'],
    readonlyFields: ['id', 'created_at'],
    requiredFields: ['course_id', 'title'],
    defaults: { watch_enabled: true, download_enabled: false, duration_seconds: 0 }
  },
  upcoming_batches: {
    label: 'Upcoming Batches',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'batch',
    rbac: 'courses',
    summaryFields: ['id', 'course_id', 'schedule_mode', 'start_date', 'seats_available', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['course_id', 'start_date'],
    defaults: { seats_available: 30, is_active: true }
  },
  certificates: {
    label: 'Certificates',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'certificate',
    rbac: 'courses',
    summaryFields: ['id', 'cert_code', 'student_id', 'course_id', 'status', 'issued_at'],
    readonlyFields: ['id', 'issued_at'],
    requiredFields: ['student_id', 'course_id'],
    enums: {
      status: ['ISSUED', 'REVOKED', 'PENDING']
    },
    defaults: { status: 'ISSUED' }
  },
  course_modules_assignments: {
    label: 'Modules & Assignments',
    group: 'Courses & Learning',
    idField: 'id',
    counterKey: 'assignment',
    rbac: 'courses',
    summaryFields: ['id', 'course_id', 'module_title', 'due_date', 'notes_file_path'],
    readonlyFields: ['id'],
    requiredFields: ['course_id', 'module_title'],
    defaults: {}
  },
  assignment_submissions: {
    label: 'Assignment Submissions',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'students',
    summaryFields: ['id', 'module_id', 'student_id', 'score', 'status', 'submitted_at'],
    readonlyFields: ['id', 'submitted_at'],
    enums: { status: ['SUBMITTED', 'GRADED', 'RESUBMIT', 'REJECTED'] },
    defaults: { status: 'SUBMITTED' }
  },
  attendance_records: {
    label: 'Attendance Records',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'students',
    summaryFields: ['id', 'course_id', 'student_id', 'batch_label', 'session_date', 'status', 'note'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['PRESENT', 'ABSENT', 'LATE', 'EXCUSED'] },
    defaults: { status: 'PRESENT' }
  },
  leave_requests: {
    label: 'Leave Requests',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'students',
    summaryFields: ['id', 'student_id', 'course_id', 'from_date', 'to_date', 'reason', 'status'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['PENDING', 'APPROVED', 'REJECTED'] },
    defaults: { status: 'PENDING' }
  },
  quizzes: {
    label: 'Quizzes',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'courses',
    summaryFields: ['id', 'course_id', 'title', 'duration_mins', 'pass_pct', 'max_attempts', 'is_active'],
    readonlyFields: ['id', 'created_at'],
    requiredFields: ['course_id', 'title'],
    defaults: { duration_mins: 20, pass_pct: 60, max_attempts: 2, is_active: true, questions: [] }
  },
  transactions: {
    label: 'Transactions & Payments',
    group: 'Finance & Payments',
    idField: 'id',
    counterKey: 'tx',
    rbac: 'finance',
    summaryFields: ['id', 'tx_code', 'user_id', 'tx_type', 'amount_pkr', 'credits_delta', 'tx_reference', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    enums: {
      tx_type: ['CREDIT_TOPUP', 'COURSE_FEE', 'AGENT_PAYOUT', 'REFERRAL_BONUS', 'ADMIN_ADJUSTMENT', 'WITHDRAWAL', 'SERVICE_FEE'],
      status: ['PENDING', 'VERIFIED', 'APPROVED', 'REJECTED', 'CANCELLED']
    },
    defaults: { status: 'PENDING', amount_pkr: 0, credits_delta: 0 }
  },
  payment_methods: {
    label: 'Payment Methods',
    group: 'Finance & Payments',
    idField: 'id',
    counterKey: 'paymentMethod',
    rbac: 'finance',
    summaryFields: ['id', 'title', 'provider_name', 'method_type', 'account_title', 'account_number', 'sort_order', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['title'],
    defaults: { is_active: true, sort_order: 1 }
  },
  weekly_fee_schedules: {
    label: 'Weekly Fee Schedules',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'enrollment_id', 'student_id', 'course_id', 'total_fee_pkr', 'paid_pkr', 'outstanding_pkr', 'billing_hold'],
    readonlyFields: ['id'],
    defaults: { paid_pkr: 0, outstanding_pkr: 0, billing_hold: false }
  },
  target_packages: {
    label: 'Agent Target Packages',
    group: 'Finance & Payments',
    idField: 'id',
    counterKey: 'targetPackage',
    rbac: 'agents',
    summaryFields: ['id', 'name', 'badge', 'min_admissions', 'credit_cost', 'base_salary_pkr', 'commission_pct', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['name'],
    defaults: { is_active: true, min_admissions: 4, credit_cost: 0, base_salary_pkr: 0, commission_pct: 5, badge: '', tagline: '', description: '', thumbnail_url: '' }
  },
  agent_target_subscriptions: {
    label: 'Agent Subscriptions',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'agents',
    summaryFields: ['id', 'agent_id', 'package_id', 'month_key', 'credits_paid', 'valid_admissions_count', 'status'],
    readonlyFields: ['id', 'activated_at'],
    enums: { status: ['ACTIVE', 'COMPLETED', 'CANCELLED', 'EXPIRED'] },
    defaults: { status: 'ACTIVE' }
  },
  commission_vesting_entries: {
    label: 'Agent Commission Entries',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'agent_id', 'student_id', 'amount_credits', 'amount_pkr', 'status', 'release_date', 'reason'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['PENDING', 'RELEASED', 'VESTED', 'CANCELLED', 'FORFEITED'] },
    defaults: { status: 'PENDING', amount_credits: 0, amount_pkr: 0 }
  },
  services_catalog: {
    label: 'Services Catalog',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'service_code', 'name', 'category', 'billing_cycle', 'price_pkr', 'credit_cost', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['name'],
    defaults: { is_active: true, price_pkr: 0, credit_cost: 0 }
  },
  referral_codes: {
    label: 'Referral & Free-Signup Codes',
    group: 'Marketing & Website',
    idField: 'id',
    counterKey: 'refCode',
    rbac: 'campaigns',
    summaryFields: ['id', 'code', 'eligible_role', 'waives_signup_fee', 'bonus_credits', 'max_uses', 'used_count', 'is_active'],
    readonlyFields: ['id', 'created_at'],
    requiredFields: ['code'],
    enums: { eligible_role: ['ANY', 'STUDENT', 'AGENT'] },
    defaults: { eligible_role: 'ANY', waives_signup_fee: false, bonus_credits: 0, max_uses: 100, used_count: 0, is_active: true }
  },
  promotions: {
    label: 'Promotions & Coupons',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'promotions',
    realtimeEvent: 'promotion:updated',
    summaryFields: ['id', 'promo_code', 'title', 'discount_kind', 'discount_value', 'eligible_role', 'usage_limit', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['promo_code', 'title'],
    enums: { discount_kind: ['PERCENT', 'FIXED_PKR', 'FIXED_CREDITS'], eligible_role: ['ANY', 'STUDENT', 'AGENT'] },
    defaults: { is_active: true, discount_kind: 'PERCENT', discount_value: 10 }
  },
  announcement_bars: {
    label: 'Announcement Bars',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'campaigns',
    realtimeEvent: 'site_config:updated',
    summaryFields: ['id', 'title', 'message', 'cta_text', 'cta_url', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['message'],
    defaults: { is_active: true, bg_color: '#14213D', text_color: '#FFFFFF' }
  },
  popup_messages: {
    label: 'Popup Messages',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'campaigns',
    realtimeEvent: 'site_config:updated',
    summaryFields: ['id', 'title', 'message', 'cta_text', 'cta_url', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['title'],
    defaults: { is_active: true }
  },
  hero_slides: {
    label: 'Hero Slider Slides',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'hero',
    realtimeEvent: 'hero:updated',
    summaryFields: ['id', 'title', 'badge_text', 'primary_cta_label', 'primary_cta_url', 'sort_order', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['title'],
    defaults: { is_active: true, sort_order: 1 }
  },
  announcements_policies: {
    label: 'Updates & Notices',
    group: 'Marketing & Website',
    idField: 'id',
    counterKey: 'update',
    rbac: 'campaigns',
    summaryFields: ['id', 'category', 'audience', 'title', 'is_active', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    requiredFields: ['title'],
    enums: { audience: ['ALL', 'STUDENTS', 'AGENTS', 'TEACHERS'] },
    defaults: { audience: 'ALL', is_active: true }
  },
  marketing_leads: {
    label: 'Marketing Leads',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'campaigns',
    summaryFields: ['id', 'full_name', 'phone', 'email', 'interested_course', 'stage', 'notes'],
    readonlyFields: ['id', 'created_at'],
    enums: { stage: ['NEW', 'CONTACTED', 'QUALIFIED', 'CONVERTED', 'LOST'] },
    defaults: { stage: 'NEW' }
  },
  newsletter_subscribers: {
    label: 'Newsletter Subscribers',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'campaigns',
    summaryFields: ['id', 'email', 'name', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'SUBSCRIBED' }
  },
  seminars_events: {
    label: 'Seminars & Events',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'campaigns',
    summaryFields: ['id', 'title', 'date_time', 'venue', 'mode', 'seat_limit', 'speaker', 'is_active'],
    readonlyFields: ['id', 'created_at'],
    requiredFields: ['title'],
    defaults: { is_active: true, mode: 'HYBRID', seat_limit: 100 }
  },
  seminar_registrations: {
    label: 'Seminar Registrations',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'campaigns',
    summaryFields: ['id', 'seminar_id', 'full_name', 'phone', 'email', 'attendance_mode', 'checked_in'],
    readonlyFields: ['id', 'created_at'],
    defaults: { checked_in: false }
  },
  scholarship_applications: {
    label: 'Scholarship Applications',
    group: 'Registrations & People',
    idField: 'id',
    rbac: 'students',
    summaryFields: ['id', 'full_name', 'email', 'phone', 'course_id', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['PENDING', 'REVIEWING', 'APPROVED', 'REJECTED'] },
    defaults: { status: 'PENDING' }
  },
  employers: {
    label: 'Employers',
    group: 'Recruitment & Partners',
    idField: 'id',
    rbac: 'jobs',
    summaryFields: ['id', 'name', 'industry', 'city', 'contact_person', 'contact_email', 'status'],
    readonlyFields: ['id', 'created_at', 'updated_at'],
    requiredFields: ['name'],
    enums: { status: ['ACTIVE', 'PAUSED', 'ARCHIVED'] },
    defaults: { status: 'ACTIVE', is_archived: false }
  },
  job_opportunities: {
    label: 'Job Opportunities',
    group: 'Recruitment & Partners',
    idField: 'id',
    rbac: 'jobs',
    summaryFields: ['id', 'title', 'company', 'location', 'work_mode', 'job_type', 'salary_pkr', 'status'],
    readonlyFields: ['id'],
    requiredFields: ['title', 'company'],
    defaults: { work_mode: 'REMOTE', job_type: 'FULL_TIME', status: 'OPEN' }
  },
  job_applications: {
    label: 'Job Applications',
    group: 'Recruitment & Partners',
    idField: 'id',
    rbac: 'candidates',
    summaryFields: ['id', 'job_id', 'applicant_name', 'email', 'phone', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['SUBMITTED', 'SHORTLISTED', 'INTERVIEW', 'HIRED', 'REJECTED'] },
    defaults: { status: 'SUBMITTED' }
  },
  job_interviews: {
    label: 'Job Interviews',
    group: 'Recruitment & Partners',
    idField: 'id',
    rbac: 'candidates',
    summaryFields: ['id', 'application_id', 'scheduled_at', 'mode', 'status', 'notes'],
    readonlyFields: ['id'],
    enums: { status: ['SCHEDULED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] },
    defaults: { status: 'SCHEDULED' }
  },
  institutional_partners: {
    label: 'Institutional Partners',
    group: 'Recruitment & Partners',
    idField: 'id',
    rbac: 'campaigns',
    summaryFields: ['id', 'name', 'city', 'contact_name', 'phone', 'promo_code', 'commission_pct', 'status'],
    readonlyFields: ['id'],
    requiredFields: ['name'],
    enums: { status: ['ACTIVE', 'PENDING', 'SUSPENDED'] },
    defaults: { status: 'ACTIVE' }
  },
  support_tickets: {
    label: 'Support Tickets',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'tickets',
    summaryFields: ['id', 'ticket_code', 'user_id', 'user_role', 'category', 'subject', 'priority', 'status'],
    readonlyFields: ['id', 'created_at', 'updated_at'],
    enums: { priority: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'], status: ['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'] },
    defaults: { priority: 'MEDIUM', status: 'OPEN', messages: [] }
  },
  contact_inquiries: {
    label: 'Contact Inquiries',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'tickets',
    summaryFields: ['id', 'full_name', 'email', 'phone', 'subject', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['NEW', 'REPLIED', 'CLOSED'] },
    defaults: { status: 'NEW' }
  },
  grievances_appeals: {
    label: 'Grievances & Appeals',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'tickets',
    summaryFields: ['id', 'user_id', 'subject', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    enums: { status: ['OPEN', 'UNDER_REVIEW', 'RESOLVED', 'REJECTED'] },
    defaults: { status: 'OPEN' }
  },
  policy_registry: {
    label: 'Policies & Terms',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'updates',
    summaryFields: ['id', 'code', 'title', 'version', 'effective_date', 'audience', 'is_published'],
    readonlyFields: ['id'],
    requiredFields: ['title'],
    defaults: { is_published: true, audience: 'ALL', version: '1.0' }
  },
  chatbot_faqs: {
    label: 'Help / Support FAQs',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'tickets',
    summaryFields: ['id', 'topic_key', 'question_en', 'action_label_en', 'is_active'],
    readonlyFields: ['id'],
    requiredFields: ['question_en', 'answer_en'],
    defaults: { is_active: true, keywords: [] }
  },
  notifications: {
    label: 'Notifications',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'campaigns',
    summaryFields: ['id', 'user_id', 'notif_type', 'title', 'is_read', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { is_read: false }
  },
  media_library: {
    label: 'Media Library',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'media',
    summaryFields: ['id', 'course_id', 'category', 'media_type', 'title', 'storage_mode', 'file_url'],
    readonlyFields: ['id'],
    requiredFields: ['title'],
    defaults: { storage_mode: 'PUBLIC' }
  },
  // ── Additional Operational, Media ACL, Teacher Health, Billing, Chat & Log Collections ──
  admin_roles: {
    label: 'Admin Roles & Permissions',
    group: 'System & Access',
    idField: 'id',
    rbac: 'rbac',
    superAdminOnlyDelete: true,
    summaryFields: ['id', 'role_key', 'display_name', 'description', 'is_system'],
    readonlyFields: ['id'],
    requiredFields: ['role_key', 'display_name'],
    defaults: { permissions: ['dashboard'], is_system: false }
  },
  hero_versions: {
    label: 'Hero Slider Versions',
    group: 'Marketing & Website',
    idField: 'id',
    rbac: 'hero',
    summaryFields: ['id', 'version_label', 'created_by', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  user_devices: {
    label: 'User Devices',
    group: 'System & Access',
    idField: 'id',
    rbac: 'users',
    summaryFields: ['id', 'user_id', 'device_id', 'platform', 'device_name', 'last_seen_at'],
    readonlyFields: ['id'],
    defaults: {}
  },
  email_logs: {
    label: 'Email Delivery Logs',
    group: 'System & Access',
    idField: 'id',
    rbac: 'email_otp',
    summaryFields: ['id', 'to_email', 'subject', 'status', 'provider', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'SENT' }
  },
  lecture_progress: {
    label: 'Lecture Progress',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'lectures',
    summaryFields: ['id', 'student_id', 'lecture_id', 'watched_seconds', 'completed', 'updated_at'],
    readonlyFields: ['id'],
    defaults: { watched_seconds: 0, completed: false }
  },
  media_access_grants: {
    label: 'Media Access Grants (ACL)',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'media',
    summaryFields: ['id', 'media_kind', 'media_id', 'user_id', 'course_id', 'access_level'],
    readonlyFields: ['id'],
    defaults: { access_level: 'WATCH' }
  },
  media_ratings: {
    label: 'Media Ratings',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'media',
    summaryFields: ['id', 'media_kind', 'media_id', 'user_id', 'rating', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { rating: 5 }
  },
  media_comments: {
    label: 'Media Comments',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'media',
    summaryFields: ['id', 'media_kind', 'media_id', 'user_id', 'comment_text', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  media_access_logs: {
    label: 'Media Access Logs',
    group: 'System & Access',
    idField: 'id',
    rbac: 'media',
    summaryFields: ['id', 'media_kind', 'media_id', 'user_id', 'action', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  quiz_attempts: {
    label: 'Quiz Attempts',
    group: 'Courses & Learning',
    idField: 'id',
    rbac: 'courses',
    summaryFields: ['id', 'quiz_id', 'student_id', 'score_pct', 'passed', 'submitted_at'],
    readonlyFields: ['id'],
    defaults: { passed: false, score_pct: 0 }
  },
  policy_acceptances: {
    label: 'Policy Acceptances',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'updates',
    summaryFields: ['id', 'user_id', 'policy_code', 'version', 'accepted_at'],
    readonlyFields: ['id'],
    defaults: {}
  },
  risk_flags: {
    label: 'Risk & Compliance Flags',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'users',
    summaryFields: ['id', 'user_id', 'flag_type', 'severity', 'status', 'reason'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'OPEN', severity: 'MEDIUM' }
  },
  teacher_performance: {
    label: 'Teacher Performance',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'score', 'tier', 'period', 'updated_at'],
    readonlyFields: ['id'],
    defaults: { score: 100 }
  },
  teacher_feedback: {
    label: 'Teacher Feedback',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'student_id', 'rating', 'comment', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { rating: 5 }
  },
  teacher_health_history: {
    label: 'Teacher Health History',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'delta', 'reason', 'score_after', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  teacher_warnings: {
    label: 'Teacher Warnings',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'severity', 'reason', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'ACTIVE' }
  },
  teacher_suspensions: {
    label: 'Teacher Suspensions',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'reason', 'starts_at', 'ends_at', 'status'],
    readonlyFields: ['id'],
    defaults: { status: 'ACTIVE' }
  },
  teacher_improvement_plans: {
    label: 'Teacher Improvement Plans',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'goal', 'due_date', 'status'],
    readonlyFields: ['id'],
    defaults: { status: 'OPEN' }
  },
  teacher_status_history: {
    label: 'Teacher Status History',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'from_status', 'to_status', 'reason', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  teacher_audit_logs: {
    label: 'Teacher Audit Logs',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'action', 'summary', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  teacher_appeals: {
    label: 'Teacher Appeals',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'teacher_id', 'subject', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'OPEN' }
  },
  teacher_appeal_attachments: {
    label: 'Teacher Appeal Attachments',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'appeal_id', 'file_name', 'file_url', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  teacher_appeal_comments: {
    label: 'Teacher Appeal Comments',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'appeal_id', 'author_id', 'body', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  teacher_appeal_history: {
    label: 'Teacher Appeal History',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'appeal_id', 'action', 'note', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  teacher_appeal_reviews: {
    label: 'Teacher Appeal Reviews',
    group: 'Faculty & Health',
    idField: 'id',
    rbac: 'teachers',
    summaryFields: ['id', 'appeal_id', 'reviewer_id', 'decision', 'note', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  service_subscriptions: {
    label: 'Service Subscriptions',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'user_id', 'service_id', 'status', 'next_billing_at'],
    readonlyFields: ['id'],
    defaults: { status: 'ACTIVE' }
  },
  service_billing_transactions: {
    label: 'Service Billing Transactions',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'subscription_id', 'user_id', 'amount_pkr', 'credits_used', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'PAID' }
  },
  wallet_ledger: {
    label: 'Wallet Ledger Entries',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'user_id', 'entry_type', 'amount_credits', 'amount_pkr', 'note', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  outstanding_obligations: {
    label: 'Outstanding Fee Obligations',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'user_id', 'source_type', 'amount_pkr', 'credits_due', 'status', 'due_at'],
    readonlyFields: ['id'],
    defaults: { status: 'DUE' }
  },
  billing_job_runs: {
    label: 'Billing Job Runs',
    group: 'Finance & Payments',
    idField: 'id',
    rbac: 'finance',
    summaryFields: ['id', 'job_name', 'status', 'processed_count', 'ran_at'],
    readonlyFields: ['id'],
    defaults: {}
  },
  chat_conversations: {
    label: 'Live Chat Conversations',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'chat',
    summaryFields: ['id', 'conversation_code', 'participant_user_id', 'participant_role', 'subject', 'status', 'updated_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: { status: 'OPEN' }
  },
  chat_messages: {
    label: 'Live Chat Messages',
    group: 'Support & Governance',
    idField: 'id',
    rbac: 'chat',
    summaryFields: ['id', 'conversation_id', 'sender_name', 'sender_role', 'body', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  audit_annotations: {
    label: 'Audit Log Annotations',
    group: 'System & Access',
    idField: 'id',
    rbac: 'history',
    summaryFields: ['id', 'audit_log_id', 'actor_id', 'note', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  system_activity_logs: {
    label: 'System Activity Logs',
    group: 'System & Access',
    idField: 'id',
    rbac: 'history',
    summaryFields: ['id', 'module_key', 'action_type', 'summary', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  backup_history: {
    label: 'Backup History',
    group: 'System & Access',
    idField: 'id',
    rbac: 'backups',
    summaryFields: ['id', 'backup_name', 'size_bytes', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  system_update_logs: {
    label: 'System Update Logs',
    group: 'System & Access',
    idField: 'id',
    rbac: 'updates',
    summaryFields: ['id', 'version', 'summary', 'status', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  },
  api_usage_logs: {
    label: 'API Usage Logs',
    group: 'System & Access',
    idField: 'id',
    rbac: 'mobile_api',
    summaryFields: ['id', 'api_key_id', 'endpoint', 'method', 'status_code', 'created_at'],
    readonlyFields: ['id', 'created_at'],
    defaults: {}
  }
};

// Editable top-level non-secret configuration objects (Super Admin only)
const EDITABLE_CONFIG_SECTIONS = {
  system_settings: { label: 'System Rules & Commission Rates', isMap: true },
  site_config: { label: 'Site Config & Branding', isMap: false },
  hero_settings: { label: 'Hero Slider Settings', isMap: false },
  maintenance_mode: { label: 'Maintenance Mode', isMap: false },
  backup_schedule: { label: 'Backup Schedule', isMap: false },
  api_config: { label: 'API Config', isMap: false },
  teacher_performance_settings: { label: 'Teacher Performance Settings', isMap: false },
  dashboard_configs: { label: 'Role Dashboard Layouts', isMap: false }
};

const SECRET_CONFIG_KEY_RE = /(pass|secret|token|api_key|private|encrypt|salt|hash|smtp_pass)/i;

function sendOk(res, message, data = null, status = 200) {
  return res.status(status).json({ success: true, message, data, errors: [] });
}

function sendErr(res, message, status = 400, errors = []) {
  return res.status(status).json({ success: false, message, data: null, errors });
}

function getCollectionMeta(name) {
  const key = String(name || '').trim();
  if (!Object.prototype.hasOwnProperty.call(CRUD_COLLECTIONS, key)) return null;
  const meta = CRUD_COLLECTIONS[key];
  if (!Array.isArray(db[key])) return null;
  return { key, meta, arr: db[key] };
}

function sanitizeRecordOut(record) {
  if (!record || typeof record !== 'object') return record;
  const out = {};
  for (const [k, v] of Object.entries(record)) {
    if (GLOBAL_HIDDEN_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

function inferFieldMeta(key, meta, rows) {
  const fieldsMap = new Map();
  const addKey = (fk, sampleVal) => {
    if (GLOBAL_HIDDEN_KEYS.has(fk) || FORBIDDEN_INPUT_KEYS.has(fk)) return;
    if (fieldsMap.has(fk)) return;
    let type = 'text';
    if (meta.enums?.[fk]) type = 'select';
    else if (fk === 'new_password') type = 'password';
    else if (typeof sampleVal === 'boolean') type = 'boolean';
    else if (typeof sampleVal === 'number') type = 'number';
    else if (Array.isArray(sampleVal) || (sampleVal && typeof sampleVal === 'object')) type = 'json';
    else if (/description|body|message|answer|bio|notes|summary|reason|review_text/i.test(fk)) type = 'textarea';
    else if (/email/i.test(fk)) type = 'email';
    else if (/url/i.test(fk)) type = 'url';
    else if (typeof sampleVal === 'string' && sampleVal.length > 120) type = 'textarea';

    fieldsMap.set(fk, {
      key: fk,
      type,
      readonly: (meta.readonlyFields || []).includes(fk),
      required: (meta.requiredFields || []).includes(fk),
      options: meta.enums?.[fk] || null
    });
  };

  for (const sf of meta.summaryFields || []) {
    const sample = rows.find((r) => r && r[sf] !== undefined && r[sf] !== null)?.[sf];
    addKey(sf, sample);
  }
  for (const row of rows.slice(0, 10)) {
    if (!row || typeof row !== 'object') continue;
    for (const [rk, rv] of Object.entries(row)) {
      addKey(rk, rv);
    }
  }
  for (const dk of Object.keys(meta.defaults || {})) {
    addKey(dk, meta.defaults[dk]);
  }
  for (const ef of meta.extraEditableFields || []) {
    addKey(ef, '');
  }
  return Array.from(fieldsMap.values());
}

function nextIdForCollection(meta, arr) {
  if (meta.counterKey && db.counters && typeof db.counters[meta.counterKey] === 'number') {
    const val = db.counters[meta.counterKey]++;
    if (!arr.some((r) => Number(r[meta.idField]) === val)) return val;
  }
  let maxId = 0;
  for (const row of arr) {
    const n = Number(row?.[meta.idField] || 0);
    if (Number.isFinite(n) && n > maxId) maxId = n;
  }
  return maxId + 1;
}

function coerceFieldValue(key, rawVal, existingVal, meta) {
  if (meta.enums?.[key]) {
    const str = sanitizeText(rawVal, 120);
    if (!meta.enums[key].includes(str)) {
      throw new Error(`Invalid value "${str}" for ${key}. Allowed: ${meta.enums[key].join(', ')}.`);
    }
    return str;
  }
  if (typeof existingVal === 'boolean') {
    return rawVal === true || rawVal === 'true' || rawVal === 1 || rawVal === '1';
  }
  if (typeof existingVal === 'number') {
    if (rawVal === '' || rawVal === null || rawVal === undefined) return 0;
    const num = Number(rawVal);
    if (!Number.isFinite(num)) throw new Error(`Field ${key} must be a valid number.`);
    return num;
  }
  if (Array.isArray(existingVal) || (existingVal && typeof existingVal === 'object')) {
    if (typeof rawVal === 'object' && rawVal !== null) return rawVal;
    if (typeof rawVal === 'string') {
      const trimmed = rawVal.trim();
      if (!trimmed) return Array.isArray(existingVal) ? [] : {};
      try {
        return JSON.parse(trimmed);
      } catch {
        throw new Error(`Field ${key} must be valid JSON.`);
      }
    }
  }
  if (rawVal === null || rawVal === undefined) return null;
  if (typeof rawVal === 'boolean' || typeof rawVal === 'number') return rawVal;
  if (typeof rawVal === 'object') return rawVal;
  const maxLen = /body|description|bio|answer|message|notes|summary|reason|review_text/i.test(key) ? 5000 : 1000;
  return sanitizeText(rawVal, maxLen);
}

function checkCollectionPerm(action) {
  return (req, res, next) => {
    const found = getCollectionMeta(req.params.collection);
    if (!found) return sendErr(res, 'Collection not found or not editable.', 404);
    if (action === 'delete' && found.meta.superAdminOnlyDelete) {
      return requireAdminPermission(found.meta.rbac, 'delete')(req, res, () => {
        if (!hasAdminPermission(req.user, '*')) {
          return sendErr(res, 'Only Super Admin can delete registration/user accounts.', 403, ['SUPER_ADMIN_ONLY']);
        }
        return next();
      });
    }
    return requireAdminPermission(found.meta.rbac, action)(req, res, next);
  };
}

// ── 1. Schema / Directory of all CRUD-enabled collections ────────────────────
router.get('/admin/crud/schema', requireAdminPermission('dashboard', 'view'), (req, res) => {
  const collections = [];
  for (const [key, meta] of Object.entries(CRUD_COLLECTIONS)) {
    const rows = Array.isArray(db[key]) ? db[key] : [];
    // Show collections the admin can at least view
    if (!hasAdminPermission(req.user, meta.rbac, 'view')) continue;
    collections.push({
      key,
      label: meta.label,
      group: meta.group,
      id_field: meta.idField,
      count: rows.length,
      summary_fields: meta.summaryFields,
      can_delete: meta.superAdminOnlyDelete ? hasAdminPermission(req.user, '*') : hasAdminPermission(req.user, meta.rbac, 'delete'),
      fields: inferFieldMeta(key, meta, rows)
    });
  }
  return sendOk(res, 'Master CRUD schema loaded.', { collections });
});

// ── 1b. Global Search Across ALL Editable Collections ────────────────────────
router.get('/admin/crud/global-search', requireAdminPermission('dashboard', 'view'), (req, res) => {
  const q = String(req.query.q || '').trim().toLowerCase();
  if (q.length < 2) return sendErr(res, 'Enter at least 2 characters to search across all records.', 400);

  const matches = [];
  for (const [key, meta] of Object.entries(CRUD_COLLECTIONS)) {
    if (!hasAdminPermission(req.user, meta.rbac, 'view')) continue;
    const rows = Array.isArray(db[key]) ? db[key] : [];
    for (const rawRow of rows) {
      if (!rawRow || typeof rawRow !== 'object') continue;
      const rec = sanitizeRecordOut(rawRow);
      const hit = Object.values(rec).some((val) => {
        if (val === null || val === undefined) return false;
        const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
        return s.toLowerCase().includes(q);
      });
      if (hit) {
        const preview = rec.full_name || rec.title || rec.subject || rec.email || rec.ticket_code || rec.static_id || rec.code || rec.name || rec.summary || `#${rec[meta.idField]}`;
        matches.push({
          collection: key,
          collection_label: meta.label,
          group: meta.group,
          id_field: meta.idField,
          id: rec[meta.idField],
          preview: String(preview).slice(0, 120),
          status: rec.status || rec.stage || '',
          can_delete: meta.superAdminOnlyDelete ? hasAdminPermission(req.user, '*') : hasAdminPermission(req.user, meta.rbac, 'delete')
        });
        if (matches.length >= 60) break;
      }
    }
    if (matches.length >= 60) break;
  }
  return sendOk(res, `Found ${matches.length} matching record(s) across platform.`, { matches });
});

// ── 1c. Editable Global Settings & Config Sections (Super Admin Only) ────────
router.get('/admin/crud-settings', requireAdminPermission('dashboard', 'view'), (req, res) => {
  if (!hasAdminPermission(req.user, '*')) {
    return sendErr(res, 'Only Super Admin can view and edit all system configuration settings.', 403, ['SUPER_ADMIN_ONLY']);
  }
  const sections = [];
  for (const [secKey, meta] of Object.entries(EDITABLE_CONFIG_SECTIONS)) {
    const raw = db[secKey];
    if (!raw) continue;
    const entries = {};
    if (meta.isMap && raw instanceof Map) {
      for (const [k, v] of raw.entries()) {
        if (SECRET_CONFIG_KEY_RE.test(k)) continue;
        entries[k] = v;
      }
    } else if (typeof raw === 'object') {
      for (const [k, v] of Object.entries(raw)) {
        if (SECRET_CONFIG_KEY_RE.test(k)) continue;
        entries[k] = v;
      }
    }
    sections.push({ key: secKey, label: meta.label, is_map: meta.isMap, entries });
  }
  return sendOk(res, 'System settings loaded.', { sections });
});

router.patch('/admin/crud-settings/:section', verifySameOriginMutation, requireAdminPermission('dashboard', 'edit'), (req, res) => {
  if (!hasAdminPermission(req.user, '*')) {
    return sendErr(res, 'Only Super Admin can modify system configuration settings.', 403, ['SUPER_ADMIN_ONLY']);
  }
  const secKey = String(req.params.section || '').trim();
  const meta = Object.prototype.hasOwnProperty.call(EDITABLE_CONFIG_SECTIONS, secKey) ? EDITABLE_CONFIG_SECTIONS[secKey] : null;
  if (!meta || !db[secKey]) return sendErr(res, 'Configuration section not found.', 404);

  const updates = req.body?.entries && typeof req.body.entries === 'object' ? req.body.entries : (req.body && typeof req.body === 'object' ? req.body : {});
  const changed = [];
  for (const [k, rawVal] of Object.entries(updates)) {
    if (FORBIDDEN_INPUT_KEYS.has(k) || SECRET_CONFIG_KEY_RE.test(k)) continue;
    if (meta.isMap && db[secKey] instanceof Map) {
      const nextStr = sanitizeText(rawVal, 1000);
      if (String(db[secKey].get(k) ?? '') !== nextStr) {
        db[secKey].set(k, nextStr);
        changed.push(k);
      }
    } else if (typeof db[secKey] === 'object') {
      const prev = db[secKey][k];
      let nextVal = rawVal;
      if (typeof prev === 'boolean') nextVal = rawVal === true || rawVal === 'true' || rawVal === 1 || rawVal === '1';
      else if (typeof prev === 'number') {
        const n = Number(rawVal);
        if (!Number.isFinite(n)) continue;
        nextVal = n;
      } else if (prev && typeof prev === 'object') {
        if (typeof rawVal === 'string') {
          try { nextVal = JSON.parse(rawVal); } catch { continue; }
        }
      } else if (typeof rawVal === 'string') {
        nextVal = sanitizeText(rawVal, 2000);
      }
      if (JSON.stringify(prev) !== JSON.stringify(nextVal)) {
        db[secKey][k] = nextVal;
        changed.push(k);
      }
    }
  }
  appendAuditLog({
    actorId: req.user.id,
    action: 'CRUD_SETTINGS_UPDATE',
    targetTable: secKey,
    targetId: 0,
    details: { changed_keys: changed },
    ipAddress: req.ip || 'unknown'
  });
  persistCmsState();
  broadcastCampaignUpdate('site_config:updated', { section: secKey, changed });
  return sendOk(res, `Updated ${meta.label} (${changed.length} setting${changed.length === 1 ? '' : 's'} changed).`, { section: secKey, changed_keys: changed });
});

// ── 2. List & Search Records ─────────────────────────────────────────────────
router.get('/admin/crud/:collection', checkCollectionPerm('view'), (req, res) => {
  const found = getCollectionMeta(req.params.collection);
  if (!found) return sendErr(res, 'Collection not found.', 404);
  const { key, meta, arr } = found;

  const q = String(req.query.q || '').trim().toLowerCase();
  const limit = Math.min(100, Math.max(1, safePositiveInt(req.query.limit, 50, 100)));
  const page = Math.max(1, safePositiveInt(req.query.page, 1, 10000));

  let rows = arr.map(sanitizeRecordOut);
  if (q) {
    rows = rows.filter((row) =>
      Object.values(row).some((val) => {
        if (val === null || val === undefined) return false;
        const s = typeof val === 'object' ? JSON.stringify(val) : String(val);
        return s.toLowerCase().includes(q);
      })
    );
  }

  // Sort newest ID first for intuitive admin review
  rows.sort((a, b) => {
    const na = Number(a?.[meta.idField]);
    const nb = Number(b?.[meta.idField]);
    if (Number.isFinite(na) && Number.isFinite(nb)) return nb - na;
    return String(b?.[meta.idField] || '').localeCompare(String(a?.[meta.idField] || ''));
  });

  const total = rows.length;
  const start = (page - 1) * limit;
  const items = rows.slice(start, start + limit);

  return sendOk(res, `${meta.label} loaded.`, {
    collection: key,
    label: meta.label,
    id_field: meta.idField,
    total,
    page,
    limit,
    fields: inferFieldMeta(key, meta, arr),
    summary_fields: meta.summaryFields,
    can_delete: meta.superAdminOnlyDelete ? hasAdminPermission(req.user, '*') : hasAdminPermission(req.user, meta.rbac, 'delete'),
    items
  });
});

// ── 3. Read Single Record ────────────────────────────────────────────────────
router.get('/admin/crud/:collection/:id', checkCollectionPerm('view'), (req, res) => {
  const found = getCollectionMeta(req.params.collection);
  if (!found) return sendErr(res, 'Collection not found.', 404);
  const { meta, arr } = found;
  const idVal = String(req.params.id || '').trim();
  const row = arr.find((r) => String(r?.[meta.idField]) === idVal);
  if (!row) return sendErr(res, 'Record not found.', 404);
  return sendOk(res, 'Record loaded.', {
    id_field: meta.idField,
    record: sanitizeRecordOut(row),
    fields: inferFieldMeta(found.key, meta, arr)
  });
});

// ── 4. Create New Record ─────────────────────────────────────────────────────
router.post('/admin/crud/:collection', verifySameOriginMutation, checkCollectionPerm('create'), (req, res) => {
  try {
    const found = getCollectionMeta(req.params.collection);
    if (!found) return sendErr(res, 'Collection not found.', 404);
    const { key, meta, arr } = found;
    const body = req.body && typeof req.body === 'object' ? req.body : {};

    const newRec = { ...(meta.defaults || {}) };
    if (meta.idField === 'id') {
      newRec.id = nextIdForCollection(meta, arr);
    } else if (body[meta.idField] !== undefined) {
      newRec[meta.idField] = Number(body[meta.idField]) || sanitizeText(body[meta.idField], 80);
    }

    const templateRow = arr[0] || {};
    for (const [k, rawVal] of Object.entries(body)) {
      if (FORBIDDEN_INPUT_KEYS.has(k) || (meta.readonlyFields || []).includes(k)) continue;
      if (k === 'new_password') continue;
      if (k === meta.idField && meta.idField === 'id') continue;
      const sample = templateRow[k] !== undefined ? templateRow[k] : newRec[k];
      newRec[k] = coerceFieldValue(k, rawVal, sample, meta);
    }

    for (const reqField of meta.requiredFields || []) {
      const val = newRec[reqField];
      if (val === undefined || val === null || String(val).trim() === '') {
        return sendErr(res, `Required field "${reqField}" cannot be empty.`, 400);
      }
    }

    if (key === 'users') {
      const email = String(newRec.email || '').trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
        return sendErr(res, 'Enter a valid email address.', 400);
      }
      if (db.users.some((u) => String(u.email || '').toLowerCase() === email)) {
        return sendErr(res, 'A user with this email already exists.', 409);
      }
      newRec.email = email;
      const pw = typeof body.new_password === 'string' ? body.new_password : '';
      if (pw.length > 0 && pw.length < 6) {
        return sendErr(res, 'Password must be at least 6 characters.', 400);
      }
      newRec.password_hash = pw ? hashPassword(pw) : null;
      if (pw && newRec.role === 'ADMIN') newRec.password_changed_via_dashboard = true;
      newRec.created_at = new Date().toISOString();
      newRec.updated_at = new Date().toISOString();
      if (newRec.role === 'ADMIN' && !hasAdminPermission(req.user, '*')) {
        return sendErr(res, 'Only Super Admin can create ADMIN accounts.', 403);
      }
    } else if (templateRow.created_at !== undefined && !newRec.created_at) {
      newRec.created_at = new Date().toISOString();
    }

    arr.push(newRec);
    appendAuditLog({
      actorId: req.user.id,
      action: 'CRUD_CREATE',
      targetTable: key,
      targetId: newRec[meta.idField],
      details: { collection: key },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    if (meta.realtimeEvent) {
      broadcastCampaignUpdate(meta.realtimeEvent, { action: 'create', id: newRec[meta.idField] });
    }
    return sendOk(res, `Created new record in ${meta.label}.`, { record: sanitizeRecordOut(newRec) }, 201);
  } catch (err) {
    return sendErr(res, err.message || 'Unable to create record.', 400);
  }
});

// ── 5. Update Existing Record ────────────────────────────────────────────────
router.patch('/admin/crud/:collection/:id', verifySameOriginMutation, checkCollectionPerm('edit'), (req, res) => {
  try {
    const found = getCollectionMeta(req.params.collection);
    if (!found) return sendErr(res, 'Collection not found.', 404);
    const { key, meta, arr } = found;
    const idVal = String(req.params.id || '').trim();
    const record = arr.find((r) => String(r?.[meta.idField]) === idVal);
    if (!record) return sendErr(res, 'Record not found.', 404);

    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const changedKeys = [];

    if (key === 'users') {
      if (body.role !== undefined && String(body.role) !== String(record.role)) {
        if (!hasAdminPermission(req.user, '*')) {
          return sendErr(res, 'Only Super Admin can change user roles.', 403);
        }
        if (Number(record.id) === Number(req.user.id) && String(body.role) !== 'ADMIN') {
          return sendErr(res, 'You cannot remove your own ADMIN role.', 400);
        }
      }
      if (body.email !== undefined) {
        const email = String(body.email || '').trim().toLowerCase();
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
          return sendErr(res, 'Enter a valid email address.', 400);
        }
        const dup = db.users.some((u) => Number(u.id) !== Number(record.id) && String(u.email || '').toLowerCase() === email);
        if (dup) return sendErr(res, 'Another account already uses this email.', 409);
        body.email = email;
      }
      if (typeof body.new_password === 'string' && body.new_password.trim().length > 0) {
        if (record.role === 'ADMIN' && !hasAdminPermission(req.user, '*')) {
          return sendErr(res, 'Only Super Admin can reset or change an Admin password.', 403);
        }
        if (body.new_password.length < 6) {
          return sendErr(res, 'New password must be at least 6 characters.', 400);
        }
        record.password_hash = hashPassword(body.new_password);
        if (record.role === 'ADMIN') record.password_changed_via_dashboard = true;
        changedKeys.push('password');
      }
    }

    for (const [k, rawVal] of Object.entries(body)) {
      if (FORBIDDEN_INPUT_KEYS.has(k) || (meta.readonlyFields || []).includes(k)) continue;
      if (k === 'new_password' || k === meta.idField) continue;
      const nextVal = coerceFieldValue(k, rawVal, record[k], meta);
      if (JSON.stringify(record[k]) !== JSON.stringify(nextVal)) {
        record[k] = nextVal;
        changedKeys.push(k);
      }
    }

    if ('updated_at' in record) {
      record.updated_at = new Date().toISOString();
    }

    appendAuditLog({
      actorId: req.user.id,
      action: 'CRUD_UPDATE',
      targetTable: key,
      targetId: record[meta.idField],
      details: { changed_fields: changedKeys },
      ipAddress: req.ip || 'unknown'
    });
    persistCmsState();
    if (meta.realtimeEvent) {
      broadcastCampaignUpdate(meta.realtimeEvent, { action: 'update', id: record[meta.idField] });
    }
    return sendOk(res, `Updated ${meta.label} record #${record[meta.idField]}.`, {
      record: sanitizeRecordOut(record),
      changed_fields: changedKeys
    });
  } catch (err) {
    return sendErr(res, err.message || 'Unable to update record.', 400);
  }
});

// ── 6. Delete Record (with cascade protection for Users) ─────────────────────
function deleteRecordByCollectionAndId(req, res, collectionKey, rawId) {
  const found = getCollectionMeta(collectionKey);
  if (!found) return sendErr(res, 'Collection not found.', 404);
  const { key, meta, arr } = found;
  const idVal = String(rawId || '').trim();
  const idx = arr.findIndex((r) => String(r?.[meta.idField]) === idVal);
  if (idx === -1) return sendErr(res, 'Record not found.', 404);

  const target = arr[idx];

  if (key === 'users') {
    const targetUid = Number(target.id);
    if (targetUid === Number(req.user.id)) {
      return sendErr(res, 'You cannot delete your own currently logged-in Admin account.', 400);
    }
    if (target.role === 'ADMIN') {
      const remainingAdmins = db.users.filter((u) => u.role === 'ADMIN' && Number(u.id) !== targetUid && u.status !== 'SUSPENDED');
      if (!remainingAdmins.length) {
        return sendErr(res, 'Cannot delete the last remaining active Super Admin account.', 400);
      }
    }
    // Cascade remove linked registrations/tokens/docs cleanly
    db.enrollments = db.enrollments.filter((e) => Number(e.student_id) !== targetUid);
    db.identity_documents = db.identity_documents.filter((d) => Number(d.user_id) !== targetUid);
    db.agent_profiles = db.agent_profiles.filter((a) => Number(a.user_id) !== targetUid);
    db.refresh_tokens = db.refresh_tokens.filter((rt) => Number(rt.user_id) !== targetUid);
  }

  arr.splice(idx, 1);

  appendAuditLog({
    actorId: req.user.id,
    action: 'CRUD_DELETE',
    targetTable: key,
    targetId: idVal,
    details: { collection: key, deleted_label: target.full_name || target.title || target.email || target.code || idVal },
    ipAddress: req.ip || 'unknown'
  });
  persistCmsState();
  if (meta.realtimeEvent) {
    broadcastCampaignUpdate(meta.realtimeEvent, { action: 'delete', id: idVal });
  }
  return sendOk(res, `Deleted record #${idVal} from ${meta.label}.`, { deleted_id: idVal });
}

router.delete('/admin/crud/:collection/:id', verifySameOriginMutation, checkCollectionPerm('delete'), (req, res) => {
  return deleteRecordByCollectionAndId(req, res, req.params.collection, req.params.id);
});

// Direct REST convenience delete endpoints for core records
router.delete('/admin/users/:id', verifySameOriginMutation, requireAdminPermission('users', 'delete'), (req, res) => {
  if (!hasAdminPermission(req.user, '*')) {
    return sendErr(res, 'Only Super Admin can delete user/registration accounts.', 403, ['SUPER_ADMIN_ONLY']);
  }
  if (!findUserById(req.params.id)) return sendErr(res, 'User not found.', 404);
  return deleteRecordByCollectionAndId(req, res, 'users', req.params.id);
});

router.delete('/admin/enrollments/:id', verifySameOriginMutation, requireAdminPermission('students', 'delete'), (req, res) => {
  return deleteRecordByCollectionAndId(req, res, 'enrollments', req.params.id);
});

router.delete('/admin/transactions/:id', verifySameOriginMutation, requireAdminPermission('finance', 'delete'), (req, res) => {
  return deleteRecordByCollectionAndId(req, res, 'transactions', req.params.id);
});

router.delete('/admin/certificates/:id', verifySameOriginMutation, requireAdminPermission('courses', 'delete'), (req, res) => {
  return deleteRecordByCollectionAndId(req, res, 'certificates', req.params.id);
});

router.delete('/admin/reviews/:id', verifySameOriginMutation, requireAdminPermission('courses', 'delete'), (req, res) => {
  return deleteRecordByCollectionAndId(req, res, 'course_reviews', req.params.id);
});

export default router;
