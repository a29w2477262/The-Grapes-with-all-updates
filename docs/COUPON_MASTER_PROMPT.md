# Master Design Prompt — Production Coupon & Promo Code System
**Project:** The Grapes Institute (`thegrapesofficial.com`)

## 1. Objective
Design and implement a production-ready, server-authoritative Coupon & Promo Code system with WooCommerce-grade administrative listing and full lifecycle control, integrated consistently across public catalog, signup, cart, checkout, and role-specific dashboards.

## 2. Core Data Model (`promotions`)
Each coupon record supports:
- **Identity:** `id`, `promo_code` (unique uppercase `A-Z0-9_-`, max 40 chars), `title` (EN), `title_ur` (UR optional), `banner_text`, `admin_notes`.
- **Discount Mechanics:**
  - `promo_type`: `COURSE_DISCOUNT | SERVICE_DISCOUNT | REGISTRATION_OFFER | AGENT_BONUS`
  - `discount_kind`: `PERCENT | FIXED_PKR`
  - `discount_value`: `1–100` when `PERCENT`; positive integer PKR when `FIXED_PKR`
  - `max_discount_pkr` (optional cap for percentage coupons)
  - `min_spend_pkr` (minimum order subtotal required)
- **Eligibility & Isolation:**
  - `eligible_role`: `ALL | STUDENT | AGENT | PUBLIC`
  - `target_scope`: `ALL | SELECTED_COURSES`
  - `applicable_course_ids`: `number[]` (empty = all courses)
  - `excluded_course_ids`: `number[]`
  - `first_order_only`: `0 | 1`
- **Limits & Schedule:**
  - `usage_limit` (global cap, `null` = unlimited)
  - `per_user_limit` (per-account cap, non-rejected transactions)
  - `used_count` (read-only counter incremented only on verified redemption, resettable by Admin)
  - `starts_at`, `ends_at` (ISO timestamps, `ends_at >= starts_at`)
- **Lifecycle Status:** `is_active` (`1` active / `0` paused), `is_archived` (`1` archived / `0` live), derived display statuses: `ACTIVE`, `PAUSED`, `SCHEDULED`, `EXPIRED`, `EXHAUSTED`, `ARCHIVED`.

## 3. Server-Side Evaluation & Security Rules
- **Single Source of Truth:** All discount calculations execute server-side in `POST /api/v1/promotions/evaluate` and are re-verified inside `POST /api/v1/checkout/submit`. Client-submitted discount values are never trusted.
- **Role Firewall:** `AGENT_BONUS` and `AGENT`-restricted coupons are strictly hidden from `GET /api/v1/promotions/active` for non-Agents/non-Admins and rejected (`403`) on Student/Public evaluation or checkout.
- **Guardrails:** Reject inactive, archived, out-of-window, globally exhausted, per-user exhausted, below-min-spend, course-excluded, and repeat-order (when `first_order_only = 1`) coupons with clear human-readable messages.
- **RBAC & CSRF:** All `/api/v1/admin/promotions*` endpoints enforce `requireAdminPerm('promotions', action)` and `verifySameOriginMutation`. CSV exports sanitize formula-injection prefixes (`=`, `+`, `-`, `@`, tab, CR).
- **Rate Limiting:** Evaluation endpoint is rate-limited to prevent brute-force coupon guessing.

## 4. Admin Dashboard — WooCommerce-Style Listing & Control Center
- **KPI Summary Strip:** Total, Active Now, Scheduled/Paused, Expired/Exhausted, Total Redemptions.
- **Status Tabs with Live Counts:** `All | Active | Paused | Scheduled | Expired | Exhausted | Archived`.
- **Search, Filter & Sort:** Live search (code, title, banner), filter by Type, Eligible Role, Discount Kind, sort by Newest, Code A–Z, Most Used, Expiring Soon, Highest Discount.
- **Bulk Actions:** Activate, Pause, Archive, Restore, Reset Usage, Delete Permanently (inline confirmation bar — no native browser popups).
- **Table & Inline Row Actions:** Thumbnail-free scannable monospace code with 1-click Copy, Discount summary, Type & Course Scope, Role badge, Usage bar (`used / limit` + per-user limit), Schedule window, Status toggle, and row links: `Edit | Quick Edit | Duplicate | Pause/Activate | Archive/Restore | Delete (2-click confirm)`.
- **Full Create / Edit Modal:** Random code generator (`TGI-XXXXXX`), EN/UR titles, discount rules, min/max bounds, course inclusion/exclusion checkboxes, first-order-only flag, schedule pickers, banner text, internal admin notes.
- **Live Server Calculator & CSV/JSON Export:** Simulate any coupon against role, course, and amount PKR; export filtered/full coupon catalog safely.

## 5. Multi-Page User Integration
- **Shared Coupon Helper (`tgi-coupon-widget.js`):** Persists a verified pending coupon (`localStorage` key `tgi_pending_coupon`), syncs across pages, validates strictly via `POST /api/v1/promotions/evaluate`, and supports `?promo=CODE` URL prefill.
- **Cart Summary (Signup Page) & Slide-Out Drawer:** Compact Coupon / Promo Code input with live discount preview carried automatically to Checkout.
- **Fee Checkout (Desktop & Mobile):** Auto-populates persisted or `?promo=` coupon code, displays itemized Original Fee, Discount, Wallet Credits, and Net Payable PKR, and re-validates on submission.
- **Student & Agent Portals:** Shows role-eligible active coupon offers and a quick-apply coupon checker that launches Fee Checkout with the verified code pre-applied.

## 6. Verification & Production Checklist
1. Unit/API tests verify: create/edit/rename/duplicate/bulk/archive/restore/delete, `%` clamping (`1–100`), course inclusion/exclusion, `first_order_only`, per-user & global limits, agent-only isolation (`403` for students), CSV formula neutralization, and `?promo=` / UI hook presence.
2. Zero `innerHTML` with user-controlled strings; zero native `alert`/`confirm`/`prompt`.
3. Compile, lint, full test suite pass, dev server restart, and clean archive rebuild.
