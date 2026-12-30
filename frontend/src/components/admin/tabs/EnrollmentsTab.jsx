import React, { useState, useEffect, useMemo, useRef } from 'react';
import axios from 'axios';
import { useToast } from '../../../hooks/use-toast';
import { FileSpreadsheet, Download, Search, CreditCard, Building2, Upload, Globe, ChevronDown, ChevronUp, LayoutList, Table2, Mail, ClipboardList, Columns3, Filter } from 'lucide-react';
import { Input } from '../../ui/input';
import { Label } from '../../ui/label';
import { Switch } from '../../ui/switch';
import { Button } from '../../ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/popover';
import { Checkbox } from '../../ui/checkbox';
import { cn, formatDateDMonYyyyUpper, formatDateTimeDMonYyyyUpper } from '@/lib/utils';

const API = `${process.env.REACT_APP_BACKEND_URL || ''}/api`;

const STATUS_MAP = {
  completed: { label: 'Completed', color: 'bg-green-100 text-green-700' },
  paid: { label: 'Paid', color: 'bg-green-100 text-green-700' },
  pending: { label: 'Pending', color: 'bg-yellow-100 text-yellow-700' },
  checkout_started: { label: 'Checkout Started', color: 'bg-blue-100 text-blue-700' },
  partially_paid: { label: 'Partially Paid', color: 'bg-amber-100 text-amber-800' },
  india_payment_proof_submitted: { label: 'Proof Submitted', color: 'bg-indigo-100 text-indigo-700' },
  india_payment_approved: { label: 'Approved', color: 'bg-green-100 text-green-700' },
  india_payment_rejected: { label: 'Rejected', color: 'bg-red-100 text-red-700' },
  otp_verified: { label: 'OTP Verified', color: 'bg-purple-100 text-purple-700' },
  started: { label: 'Started', color: 'bg-gray-100 text-gray-600' },
  abandoned: { label: 'Abandoned', color: 'bg-gray-100 text-gray-500' },
};

const PAID_PAYMENT_STATUSES = new Set(['paid', 'complete', 'completed']);
const COMPLETED_ENROLL_STATUSES = new Set(['completed', 'paid', 'india_payment_approved']);

/** Paid checkout can leave enrollment.status stale at checkout_started — prefer payment row. */
function getEffectiveEnrollmentStatus(enrollment) {
  const st = String(enrollment?.status || '').toLowerCase();
  if (COMPLETED_ENROLL_STATUSES.has(st)) return enrollment.status || st;
  const paySt = String(enrollment?.payment?.payment_status || '').toLowerCase();
  if (PAID_PAYMENT_STATUSES.has(paySt)) return 'completed';
  return enrollment?.status || 'pending';
}

const PAYMENT_MODE_MAP = {
  stripe: { label: 'Stripe', icon: CreditCard, color: 'text-blue-600 bg-blue-50' },
  gpay: { label: 'GPay / UPI', icon: CreditCard, color: 'text-green-700 bg-green-50' },
  cash: { label: 'Cash', icon: CreditCard, color: 'text-emerald-800 bg-emerald-50' },
  bank: { label: 'Bank Transfer', icon: Building2, color: 'text-green-600 bg-green-50' },
  exly: { label: 'Exly', icon: Globe, color: 'text-purple-600 bg-purple-50' },
  other: { label: 'Other', icon: CreditCard, color: 'text-gray-600 bg-gray-50' },
  india_bank: { label: 'Bank Transfer', icon: Building2, color: 'text-green-600 bg-green-50' },
  india_exly: { label: 'Exly', icon: Globe, color: 'text-purple-600 bg-purple-50' },
  manual_proof: { label: 'Manual Proof', icon: Upload, color: 'text-amber-600 bg-amber-50' },
  free: { label: 'Free', icon: CreditCard, color: 'text-gray-500 bg-gray-50' },
};

/** Short labels for dense tables (no horizontal scroll). */
const PAYMENT_MODE_SHORT = {
  stripe: 'Card',
  gpay: 'GPay',
  cash: 'Cash',
  bank: 'Bank',
  exly: 'Exly',
  other: 'Other',
  india_bank: 'Bank',
  india_exly: 'Exly',
  manual_proof: 'Proof',
  free: 'Free',
};

const ENROLL_TABLE_INNER_CLASS = 'overflow-x-hidden w-full min-w-0';

const ENROLL_TABLE_CARD_CLASS =
  'rounded-xl border border-gray-200/90 bg-white shadow-sm overflow-hidden w-full min-w-0 max-w-full';

const ENROLL_COLS_STORAGE_KEY = 'enrollments-tab-columns-v1';

const SUMMARY_COLUMN_DEFS = [
  { id: 'serial', label: '#', weight: 2, headClass: 'text-left' },
  { id: 'invoice', label: 'Invoice', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'booker', label: 'Booker', weight: 13, headClass: 'text-left leading-tight' },
  { id: 'program', label: 'Program', weight: 13, headClass: 'text-left leading-tight' },
  { id: 'origin', label: 'Channel', weight: 6, headClass: 'text-left' },
  { id: 'pax', label: 'Pax', weight: 4, headClass: 'text-center' },
  { id: 'attend', label: 'Attend.', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'pay', label: 'Pay', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'status', label: 'Status', weight: 8, headClass: 'text-left leading-tight' },
  { id: 'date', label: 'When', weight: 10, headClass: 'text-left leading-tight' },
  { id: 'amtInr', label: 'Amt ₹', weight: 9, headClass: 'text-right leading-tight' },
  { id: 'runInr', label: 'Σ ₹', weight: 9, headClass: 'text-right leading-tight' },
  { id: 'expand', label: '▸', weight: 3, headClass: 'w-6 px-0.5' },
];

const PARTICIPANT_COLUMN_DEFS = [
  { id: 'slot', label: '#' },
  { id: 'name', label: 'Name' },
  { id: 'relation', label: 'Rel.' },
  { id: 'age', label: 'Age' },
  { id: 'gender', label: 'Gen.' },
  { id: 'country', label: 'Ctry' },
  { id: 'city', label: 'City' },
  { id: 'state', label: 'St' },
  { id: 'mode', label: 'Mode' },
  { id: 'notify', label: 'Ntf' },
  { id: 'email', label: 'Email' },
  { id: 'phone', label: 'Ph' },
  { id: 'wa', label: 'WA' },
  { id: 'first', label: '1st' },
  { id: 'ref', label: 'Ref' },
  { id: 'refBy', label: 'By' },
  { id: 'amt', label: 'Amt' },
  { id: 'cur', label: 'Cur' },
  { id: 'prog', label: 'Prog' },
  { id: 'hcYear', label: 'HC yr' },
  { id: 'booker', label: 'Booker' },
  { id: 'invoice', label: 'Inv' },
  { id: 'origin', label: 'Orig' },
  { id: 'status', label: 'Stat' },
];

const PROGRAM_BATCH_COLUMN_DEFS = [
  { id: 'serial', label: '#', weight: 3, headClass: 'text-left' },
  { id: 'seat', label: 'Seat', weight: 5, headClass: 'text-left' },
  { id: 'name', label: 'Name', weight: 14, headClass: 'text-left leading-tight' },
  { id: 'age', label: 'Age', weight: 4, headClass: 'text-left' },
  { id: 'gender', label: 'Gen.', weight: 5, headClass: 'text-left' },
  { id: 'city', label: 'City', weight: 9, headClass: 'text-left' },
  { id: 'country', label: 'Ctry', weight: 8, headClass: 'text-left' },
  { id: 'cohort', label: 'Batch', weight: 8, headClass: 'text-left leading-tight' },
  { id: 'tier', label: 'Tier', weight: 8, headClass: 'text-left leading-tight' },
  { id: 'progStart', label: 'Start', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'progEnd', label: 'End', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'mode', label: 'Mode', weight: 7, headClass: 'text-left' },
  { id: 'origin', label: 'Channel', weight: 6, headClass: 'text-left' },
  { id: 'pay', label: 'Pay', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'status', label: 'Status', weight: 9, headClass: 'text-left leading-tight' },
  { id: 'paidWhen', label: 'Paid when', weight: 10, headClass: 'text-left leading-tight' },
  { id: 'amt', label: 'Amt', weight: 7, headClass: 'text-right leading-tight' },
  { id: 'inr', label: 'INR', weight: 8, headClass: 'text-right leading-tight' },
  { id: 'runInr', label: 'Σ INR', weight: 9, headClass: 'text-right leading-tight' },
];

/** Admin-only: 3-month program tier exploded to one row per calendar month of eligibility. */
const THREE_MO_MONTHLY_COLUMN_DEFS = [
  { id: 'serial', label: '#', weight: 4, headClass: 'text-left' },
  { id: 'eligMonth', label: 'Month', weight: 8, headClass: 'text-left font-mono' },
  { id: 'eligMonthLabel', label: 'Month (label)', weight: 10, headClass: 'text-left leading-tight' },
  { id: 'cohort', label: 'Batch', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'tier', label: 'Tier', weight: 8, headClass: 'text-left leading-tight' },
  { id: 'progStart', label: 'Start', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'progEnd', label: 'End', weight: 7, headClass: 'text-left leading-tight' },
  { id: 'name', label: 'Name', weight: 14, headClass: 'text-left leading-tight' },
  { id: 'city', label: 'City', weight: 8, headClass: 'text-left' },
  { id: 'country', label: 'Ctry', weight: 6, headClass: 'text-left' },
  { id: 'mode', label: 'Mode', weight: 6, headClass: 'text-left' },
  { id: 'origin', label: 'Channel', weight: 6, headClass: 'text-left' },
  { id: 'invoice', label: 'Inv', weight: 8, headClass: 'text-left' },
  { id: 'enrollId', label: 'Enroll ID', weight: 10, headClass: 'text-left font-mono' },
];

function defaultsFromColumnDefs(defs) {
  return Object.fromEntries(defs.map((d) => [d.id, true]));
}

function ensureAtLeastOneVisible(vis, defs) {
  const merged = { ...defaultsFromColumnDefs(defs), ...vis };
  if (defs.some((d) => merged[d.id] !== false)) return merged;
  return defaultsFromColumnDefs(defs);
}

const DEFAULT_COLUMN_VISIBILITY = {
  summary: defaultsFromColumnDefs(SUMMARY_COLUMN_DEFS),
  participants: defaultsFromColumnDefs(PARTICIPANT_COLUMN_DEFS),
  programBatch: defaultsFromColumnDefs(PROGRAM_BATCH_COLUMN_DEFS),
  programThreeMo: defaultsFromColumnDefs(THREE_MO_MONTHLY_COLUMN_DEFS),
};

function loadColumnVisibility() {
  try {
    const raw = localStorage.getItem(ENROLL_COLS_STORAGE_KEY);
    if (!raw) {
      return {
        summary: { ...DEFAULT_COLUMN_VISIBILITY.summary },
        participants: { ...DEFAULT_COLUMN_VISIBILITY.participants },
        programBatch: { ...DEFAULT_COLUMN_VISIBILITY.programBatch },
        programThreeMo: { ...DEFAULT_COLUMN_VISIBILITY.programThreeMo },
      };
    }
    const parsed = JSON.parse(raw);
    return {
      summary: ensureAtLeastOneVisible(parsed.summary || {}, SUMMARY_COLUMN_DEFS),
      participants: ensureAtLeastOneVisible(parsed.participants || {}, PARTICIPANT_COLUMN_DEFS),
      programBatch: ensureAtLeastOneVisible(parsed.programBatch || {}, PROGRAM_BATCH_COLUMN_DEFS),
      programThreeMo: ensureAtLeastOneVisible(parsed.programThreeMo || {}, THREE_MO_MONTHLY_COLUMN_DEFS),
    };
  } catch {
    return {
      summary: { ...DEFAULT_COLUMN_VISIBILITY.summary },
      participants: { ...DEFAULT_COLUMN_VISIBILITY.participants },
      programBatch: { ...DEFAULT_COLUMN_VISIBILITY.programBatch },
      programThreeMo: { ...DEFAULT_COLUMN_VISIBILITY.programThreeMo },
    };
  }
}

function columnPickerMeta(viewMode) {
  if (viewMode === 'summary') return { defs: SUMMARY_COLUMN_DEFS, vk: 'summary', title: 'Checkout' };
  if (viewMode === 'participants') return { defs: PARTICIPANT_COLUMN_DEFS, vk: 'participants', title: 'Participant' };
  if (viewMode === 'program_three_month') {
    return { defs: THREE_MO_MONTHLY_COLUMN_DEFS, vk: 'programThreeMo', title: '3-mo by month' };
  }
  return { defs: PROGRAM_BATCH_COLUMN_DEFS, vk: 'programBatch', title: 'Program batch' };
}

function enrollmentOriginKey(originish) {
  const o = String(originish || '').toLowerCase();
  if (o === 'dashboard') return 'dashboard';
  if (o === 'payment_link') return 'payment_link';
  return 'website';
}

/** Stripe vs India page vs India QR (plus dashboard / admin pay link). */
function enrollmentProgramTitles(e) {
  if (Array.isArray(e?.cart_program_titles) && e.cart_program_titles.length > 0) {
    return e.cart_program_titles.filter(Boolean);
  }
  const joined = (e?.item_title || '').trim();
  if (!joined) return [];
  const parts = joined.split(' · ').map((s) => s.trim()).filter(Boolean);
  return parts.length > 0 ? parts : [joined];
}

function formatCartMoney(amount, currency) {
  if (amount == null || Number.isNaN(Number(amount))) return '—';
  const cur = String(currency || '').toLowerCase();
  const sym = { aed: 'AED ', usd: '$', inr: '₹', eur: '€', gbp: '£' }[cur] || `${cur.toUpperCase()} `;
  return `${sym}${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

function enrollmentCartPricingLines(e) {
  if (Array.isArray(e?.cart_pricing_lines) && e.cart_pricing_lines.length > 0) {
    return e.cart_pricing_lines;
  }
  return [];
}

function normalizeSeatNameKey(name) {
  return String(name || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function participantBookedSeatPrice(p, e) {
  if (!p) return null;
  const direct = p.seat_price;
  if (direct != null && !Number.isNaN(Number(direct)) && Number(direct) > 0) {
    const cur = p.seat_currency || e?.currency || e?.dashboard_mixed_currency;
    return { amount: Number(direct), currency: cur };
  }
  const lines = enrollmentCartPricingLines(e);
  const pl = lines.find(
    (row) =>
      (row.program_id && p.program_id && row.program_id === p.program_id)
      || (row.program_title && (row.program_title === (p.program_title || p.programTitle))),
  );
  if (!pl || pl.estimated) return null;
  const seats = pl.participant_seats;
  if (Array.isArray(seats) && seats.length > 0) {
    const pem = String(p.email || '').trim().toLowerCase();
    const pname = normalizeSeatNameKey(p.name);
    const hit = seats.find((s) => {
      const sn = normalizeSeatNameKey(s.participant_name);
      return pname && sn && pname === sn;
    }) || (() => {
      const emailHits = seats.filter((s) => {
        const se = String(s.participant_email || '').trim().toLowerCase();
        return pem && se && pem === se;
      });
      return emailHits.length === 1 ? emailHits[0] : null;
    })();
    if (hit && hit.seat_price != null && !Number.isNaN(Number(hit.seat_price)) && Number(hit.seat_price) > 0) {
      return { amount: Number(hit.seat_price), currency: hit.currency || pl.currency };
    }
  }
  if (pl.unit_price != null && !Number.isNaN(Number(pl.unit_price)) && Number(pl.unit_price) > 0) {
    return { amount: Number(pl.unit_price), currency: pl.currency };
  }
  return null;
}

function cartLinePerSeatLabel(line, enrollmentCurrency) {
  const seats = line?.participant_seats;
  if (Array.isArray(seats) && seats.length > 0) {
    const uniq = [...new Set(seats.map((s) => Number(s.seat_price)).filter((n) => !Number.isNaN(n) && n > 0))];
    if (uniq.length === 1) {
      return formatCartMoney(uniq[0], seats[0].currency || line.currency || enrollmentCurrency);
    }
    if (uniq.length > 1) {
      const cur = seats[0].currency || line.currency || enrollmentCurrency;
      return uniq.map((n) => formatCartMoney(n, cur)).join(' · ');
    }
  }
  return formatCartMoney(line.unit_price, line.currency || enrollmentCurrency);
}

function enrollmentFromIndiaLandingPage(e, pay = {}) {
  const created = String(pay.created_via || e.created_via || '').toLowerCase();
  if (created === 'india_landing') return true;
  return String(e.landing_path || '').startsWith('/india/');
}

function checkoutChannelKey(rowOrEnrollment) {
  const e = rowOrEnrollment || {};
  const pay = e.payment || {};
  let ch = String(rowOrEnrollment?.checkout_channel || '').toLowerCase();
  if (ch === 'india_page' && !enrollmentFromIndiaLandingPage(e, pay)) {
    ch = 'stripe';
  }
  if (ch) return ch;
  const sid = String(pay.stripe_session_id || e.stripe_session_id || '');
  if (pay.razorpay_payment_link || pay.created_via === 'india_landing_plink') return 'india_qr';
  if (enrollmentFromIndiaLandingPage(e, pay)) return 'india_page';
  const legacy = enrollmentOriginKey(e.enrollment_origin);
  if (legacy === 'dashboard' || legacy === 'payment_link') return legacy;
  if (e.dashboard_checkout_ready || e.dashboard_mixed_total != null) return 'dashboard';
  return 'stripe';
}

function isPaymentLinkEnrollment(e) {
  return !!(e?.payment_request_id || e?.enrollment_origin === 'payment_link' || e?.item_type === 'payment_link');
}

function checkoutChannelBadge(row) {
  const ch = checkoutChannelKey(row);
  if (ch === 'india_qr') return { label: 'QR', className: 'bg-cyan-100 text-cyan-900' };
  if (ch === 'india_page') return { label: 'India', className: 'bg-violet-100 text-violet-900' };
  if (ch === 'stripe') return { label: 'Stripe', className: 'bg-blue-100 text-blue-900' };
  if (ch === 'dashboard') return { label: 'Dash', className: 'bg-amber-100 text-amber-900' };
  if (ch === 'payment_link' || isPaymentLinkEnrollment(row)) {
    return { label: 'Link', className: 'bg-emerald-100 text-emerald-900' };
  }
  return { label: 'Stripe', className: 'bg-slate-100 text-slate-700' };
}

/** @deprecated use checkoutChannelBadge */
const participantOriginBadge = checkoutChannelBadge;

function getParticipantPaymentMode(row) {
  const method = String(row?.payment_method || '').toLowerCase();
  if (['gpay', 'cash', 'bank', 'exly', 'other'].includes(method)) return method;
  if (method === 'stripe') return 'stripe';
  if (method === 'manual_proof') return 'manual_proof';
  if (method === 'india_bank') return 'india_bank';
  if (method === 'india_exly') return 'india_exly';
  if (method === 'razorpay') return 'razorpay';
  if (String(row?.payment_provider || '').toLowerCase() === 'manual') return method || 'cash';
  const status = row?.enrollment_status || row?.payment_status || '';
  if (String(status).includes('india_payment')) return 'india_bank';
  return null;
}

function isManuallyTrackedParticipantRow(row) {
  const prov = String(row?.payment_provider || '').toLowerCase();
  if (prov === 'manual') return true;
  const mode = getParticipantPaymentMode(row);
  return !!(mode && mode !== 'stripe' && mode !== 'razorpay');
}

/** Admin analytics: normalize participant attendance for checkout-level summary. */
function attendanceBucket(mode) {
  const m = String(mode || '').toLowerCase().replace(/-/g, '_');
  if (m === 'offline') return 'offline';
  if (m === 'in_person') return 'in_person';
  return 'online';
}

function parseReportDateMs(iso) {
  if (!iso) return 0;
  try {
    return new Date(String(iso).replace('Z', '+00:00')).getTime();
  } catch {
    return 0;
  }
}

/** Parse YYYY-MM-DD prefix for calendar-month eligibility (IST not required; date-only). */
function parseCalendarYmd(iso) {
  if (!iso) return null;
  const s = String(iso).trim().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (!y || mo < 1 || mo > 12) return null;
  return { y, m: mo };
}

/** Inclusive list of YYYY-MM keys from chosen tier start/end dates. */
function calendarMonthsBetweenInclusive(startIso, endIso) {
  const a = parseCalendarYmd(startIso);
  const b = parseCalendarYmd(endIso);
  if (!a || !b) return [];
  if (a.y > b.y || (a.y === b.y && a.m > b.m)) return [];
  const out = [];
  let y = a.y;
  let mo = a.m;
  for (;;) {
    out.push(`${y}-${String(mo).padStart(2, '0')}`);
    if (y === b.y && mo === b.m) break;
    if (mo === 12) {
      y += 1;
      mo = 1;
    } else {
      mo += 1;
    }
  }
  return out;
}

function formatEligibilityMonthLabel(ymKey) {
  if (!ymKey || typeof ymKey !== 'string') return '—';
  const parts = ymKey.split('-');
  if (parts.length !== 2) return ymKey;
  const y = Number(parts[0]);
  const mo = Number(parts[1]);
  if (!y || mo < 1 || mo > 12) return ymKey;
  try {
    return new Date(y, mo - 1, 1).toLocaleString('en-IN', { month: 'long', year: 'numeric' });
  } catch {
    return ymKey;
  }
}

/** Admin enrollment table: D-MON-YYYY, HH:MM (local), month uppercase (e.g. 3-MAY-2026, 14:05). */
function formatEnrollReportDateTime(iso) {
  if (!iso) return '-';
  try {
    const s = formatDateTimeDMonYyyyUpper(String(iso).replace('Z', '+00:00'));
    return s === '—' ? '-' : s;
  } catch {
    return '-';
  }
}

/** Program tier / batch date cells: D-MON-YYYY from YYYY-MM-DD or ISO. */
function formatProgramYmd(iso) {
  if (!iso) return '—';
  const s = formatDateDMonYyyyUpper(iso);
  return s || '—';
}

const TIER_DATES_SOURCE_LABELS = {
  enrollment_snapshot: 'Original checkout dates',
  payment_window_match: 'Matched to payment window',
  payment_window_corrected: 'Corrected from payment window',
  portal_cohort_batch: 'Portal cohort batch',
  payment_cohort_inferred: 'Inferred from payment date',
  enrollment_snapshot_stale: 'Stale snapshot (catalog overwritten)',
  catalog_current: 'Live catalog tier',
};

function tierDatesSourceTip(row) {
  const src = row?.tier_dates_source;
  if (!src) return '';
  return TIER_DATES_SOURCE_LABELS[src] || src;
}

/** Program batch filter: show catalog name only; batch window is in Start / End columns. */
function programTitleWithoutBatchSuffix(raw) {
  const s = String(raw || '').trim();
  if (!s) return '(Untitled program)';
  return s.replace(/\s*·\s*batch\s+.+$/i, '').trim() || '(Untitled program)';
}

const PROGRAM_BATCH_NO_DATES_KEY = '__none__';

/** Stable key for a program batch window (start + end ISO dates). */
function programBatchWindowKey(row) {
  const start = String(row?.chosen_start_date || '').trim().slice(0, 10);
  const end = String(row?.chosen_end_date || '').trim().slice(0, 10);
  if (!start && !end) return PROGRAM_BATCH_NO_DATES_KEY;
  return `${start}|${end}`;
}

function programBatchWindowLabel(key) {
  if (!key || key === PROGRAM_BATCH_NO_DATES_KEY) return '(No batch dates)';
  const [start, end] = key.split('|');
  const startLabel = start ? formatProgramYmd(start) : '—';
  const endLabel = end ? formatProgramYmd(end) : '';
  return endLabel && endLabel !== '—' ? `${startLabel} → ${endLabel}` : startLabel;
}

/** Single-participant row: human-readable attendance from stored mode. */
function participantAttendanceLabel(mode) {
  const b = attendanceBucket(mode);
  if (b === 'offline') return 'Offline';
  if (b === 'in_person') return 'In person';
  if (!mode) return '—';
  return 'Online';
}

function checkoutChannelLabel(row) {
  if (row?.checkout_channel_label) return row.checkout_channel_label;
  const ch = checkoutChannelKey(row);
  if (ch === 'india_qr') return 'India QR';
  if (ch === 'india_page') return 'India page';
  if (ch === 'dashboard') return 'Dashboard';
  if (ch === 'payment_link') return 'Pay link';
  return 'Stripe';
}

function originLabel(originOrRow) {
  if (originOrRow && typeof originOrRow === 'object') return checkoutChannelLabel(originOrRow);
  const o = String(originOrRow || '').toLowerCase();
  if (o === 'dashboard') return 'Dashboard';
  if (o === 'payment_link') return 'Pay link';
  if (o === 'india_qr') return 'India QR';
  if (o === 'india_page') return 'India page';
  return 'Stripe';
}

const ORIGIN_FILTER_OPTIONS = [
  { k: 'all', label: 'All' },
  { k: 'stripe', label: 'Stripe' },
  { k: 'india_page', label: 'India page' },
  { k: 'india_qr', label: 'QR' },
  { k: 'dashboard', label: 'Dashboard' },
  { k: 'payment_link', label: 'Pay link' },
];

const FILTER_BLANKS = '(Blanks)';

const PROGRAM_BATCH_NON_FILTERABLE_COLS = new Set(['serial', 'runInr']);

function programBatchBlankOr(v) {
  const s = v == null ? '' : String(v).trim();
  return s && s !== '—' ? s : FILTER_BLANKS;
}

function programBatchSeatLabel(row) {
  const pTotal = Number(row.participant_total);
  const pIdx = Number(row.participant_index);
  if (Number.isFinite(pTotal) && pTotal > 1 && Number.isFinite(pIdx) && pIdx > 0) return `${pIdx}/${pTotal}`;
  if (Number.isFinite(pIdx) && pIdx > 0) return String(pIdx);
  return '—';
}

function programBatchStatusLabel(row) {
  const st = (row.enrollment_status || row.payment_status || '—').toLowerCase();
  const info = STATUS_MAP[st];
  return info ? info.label : row.enrollment_status || row.payment_status || '—';
}

function programBatchAmtDisplay(row) {
  const amt = Number(row.payment_amount) || 0;
  if (amt <= 0) return '0';
  const cur = (row.payment_currency || '').toLowerCase();
  const symbols = { inr: '\u20B9', aed: 'AED ', usd: '$' };
  const sym = symbols[cur] || (cur ? `${cur.toUpperCase()} ` : '');
  return `${sym}${Number(amt).toLocaleString()}`;
}

function programBatchInrDisplay(row, fxRates) {
  const inr = enrollmentAmountToInr(row.payment_amount, row.payment_currency, fxRates);
  return `\u20B9${inr.toLocaleString('en-IN')}`;
}

/** Filter value per column — must match cell display text. */
function getProgramBatchFilterValue(row, colId, fxRates = {}) {
  switch (colId) {
    case 'seat':
      return programBatchSeatLabel(row);
    case 'name':
      return programBatchBlankOr(row.participant_name);
    case 'age':
      return row.age !== '' && row.age != null ? String(row.age) : FILTER_BLANKS;
    case 'gender':
      return programBatchBlankOr(row.gender);
    case 'city':
      return programBatchBlankOr(row.city);
    case 'country':
      return programBatchBlankOr(row.country);
    case 'cohort':
    case 'progStart':
      return programBatchBlankOr(formatProgramYmd(row.chosen_start_date));
    case 'progEnd':
      return programBatchBlankOr(formatProgramYmd(row.chosen_end_date));
    case 'tier':
      return programBatchBlankOr(row.tier_label || row.catalog_program_title);
    case 'mode':
      return programBatchBlankOr(participantAttendanceLabel(row.attendance_mode));
    case 'origin':
      return participantOriginBadge(row).label;
    case 'pay': {
      const mode = getParticipantPaymentMode(row);
      if (!mode) return FILTER_BLANKS;
      return PAYMENT_MODE_SHORT[mode] || PAYMENT_MODE_MAP[mode]?.label?.split(' ')[0] || mode;
    }
    case 'status':
      return programBatchStatusLabel(row);
    case 'paidWhen':
      return row.paid_at ? formatEnrollReportDateTime(row.paid_at) : FILTER_BLANKS;
    case 'amt':
      return programBatchAmtDisplay(row);
    case 'inr':
      return programBatchInrDisplay(row, fxRates);
    default:
      return FILTER_BLANKS;
  }
}

function programBatchPassesColumnFilters(row, filters, fxRates = {}) {
  for (const [colId, sel] of Object.entries(filters)) {
    if (sel == null) continue;
    const v = getProgramBatchFilterValue(row, colId, fxRates);
    if (!sel.has(v)) return false;
  }
  return true;
}

function rowsForProgramBatchFilterOptions(allRows, columnFilters, colId, fxRates = {}) {
  return allRows.filter((row) => {
    for (const [cid, sel] of Object.entries(columnFilters)) {
      if (cid === colId || sel == null) continue;
      if (!sel.has(getProgramBatchFilterValue(row, cid, fxRates))) return false;
    }
    return true;
  });
}

function ProgramBatchExcelColumnFilter({ colId, title, optionRows, activeFilter, onSetFilter, fxRates }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const masterCheckboxRef = useRef(null);
  const options = useMemo(() => {
    const u = new Set();
    for (const row of optionRows) {
      u.add(getProgramBatchFilterValue(row, colId, fxRates));
    }
    return [...u].sort((a, b) => String(a).localeCompare(String(b), undefined, { sensitivity: 'base' }));
  }, [optionRows, colId, fxRates]);

  const filteredOpts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => String(o).toLowerCase().includes(q));
  }, [options, search]);

  const isChecked = (opt) => activeFilter === null || activeFilter.has(opt);

  const toggle = (opt) => {
    const universe = new Set(options);
    const cur = activeFilter === null ? new Set(universe) : new Set(activeFilter);
    if (cur.has(opt)) cur.delete(opt);
    else cur.add(opt);
    if (cur.size === universe.size) onSetFilter(null);
    else onSetFilter(cur);
  };

  const selectAll = () => {
    onSetFilter(null);
    setSearch('');
  };

  const unselectAll = () => {
    onSetFilter(new Set());
    setSearch('');
  };

  const allValuesSelected = activeFilter === null;
  const partiallySelected =
    activeFilter !== null && activeFilter.size > 0 && activeFilter.size < options.length;

  useEffect(() => {
    const el = masterCheckboxRef.current;
    if (el) el.indeterminate = partiallySelected;
  }, [partiallySelected, open]);

  const hasFilter = activeFilter !== null;

  return (
    <Popover open={open} onOpenChange={(v) => { setOpen(v); if (!v) setSearch(''); }}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={`program-batch-filter-${colId}`}
          className={`inline-flex shrink-0 rounded p-0.5 hover:bg-neutral-200/90 ${hasFilter ? 'text-[#217346]' : 'text-neutral-400'}`}
          title={`Filter ${title}`}
          aria-label={`Filter column ${title}`}
        >
          <Filter size={11} strokeWidth={2.5} />
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-72 p-2 text-[10px] font-lato" onClick={(e) => e.stopPropagation()}>
        <div className="space-y-2">
          <Input
            placeholder="Search values…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="h-7 text-[10px] px-2"
          />
          <div className="grid grid-cols-2 gap-1">
            <Button type="button" variant="outline" size="sm" className="h-7 text-[9px] px-1.5 py-0 w-full" onClick={selectAll}>
              Select all
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 text-[9px] px-1.5 py-0 w-full"
              data-testid={`program-batch-filter-${colId}-unselect-all`}
              onClick={unselectAll}
            >
              Unselect all
            </Button>
          </div>
          <div className="max-h-52 overflow-y-auto border border-neutral-100 rounded-md divide-y divide-neutral-50">
            {filteredOpts.length === 0 ? (
              <p className="text-neutral-400 text-[9px] p-2">No values</p>
            ) : (
              <>
                <label className="flex items-start gap-2 px-2 py-1.5 hover:bg-neutral-50 cursor-pointer border-b border-neutral-100 bg-neutral-50/80 font-semibold">
                  <input
                    ref={masterCheckboxRef}
                    type="checkbox"
                    checked={allValuesSelected}
                    onChange={(e) => (e.target.checked ? selectAll() : unselectAll())}
                    className="mt-0.5 rounded border-neutral-300 shrink-0"
                  />
                  <span className="text-neutral-900 leading-tight">(Select all)</span>
                </label>
                {filteredOpts.map((opt) => (
                  <label
                    key={`${colId}-${String(opt).slice(0, 64)}`}
                    className="flex items-start gap-2 px-2 py-1 hover:bg-neutral-50 cursor-pointer"
                  >
                    <input
                      type="checkbox"
                      checked={isChecked(opt)}
                      onChange={() => toggle(opt)}
                      className="mt-0.5 rounded border-neutral-300 shrink-0"
                    />
                    <span className="break-all text-neutral-800 leading-tight" title={String(opt)}>
                      {String(opt).length > 80 ? `${String(opt).slice(0, 80)}…` : String(opt)}
                    </span>
                  </label>
                ))}
              </>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ProgramBatchFilterableTh({ children, colId, title, className, optionRows, columnFilters, setColumnFilters, fxRates }) {
  const activeFilter = columnFilters[colId] ?? null;
  const setFilter = (next) => {
    setColumnFilters((prev) => {
      const p = { ...prev };
      if (next === null) delete p[colId];
      else p[colId] = next;
      return p;
    });
  };
  return (
    <th className={className}>
      <div className="flex items-center gap-0.5 min-w-0">
        <span className="truncate flex-1 min-w-0">{children}</span>
        <ProgramBatchExcelColumnFilter
          colId={colId}
          title={title || String(children)}
          optionRows={optionRows}
          activeFilter={activeFilter}
          onSetFilter={setFilter}
          fxRates={fxRates}
        />
      </div>
    </th>
  );
}

/** One label per enrollment from participant rows (Online / Offline / In person / Mixed / —). */
function deriveCheckoutAttendanceLabel(participants) {
  const list = Array.isArray(participants) ? participants : [];
  if (list.length === 0) return '—';
  const buckets = list.map((p) => attendanceBucket(p.attendance_mode));
  const uniq = [...new Set(buckets)];
  if (uniq.length === 1) {
    if (uniq[0] === 'offline') return 'Offline';
    if (uniq[0] === 'in_person') return 'In person';
    return 'Online';
  }
  return 'Mixed';
}

/**
 * Convert stored payment amount to INR using /api/currency/exchange-rates keys (`usd_to_inr`, etc.).
 * Falls back to rough static rates for admin display when a pair is missing.
 */
function enrollmentAmountToInr(amount, currency, rates) {
  const n = Number(amount) || 0;
  if (n <= 0) return 0;
  const c = String(currency || 'inr').toLowerCase();
  if (c === 'inr') return Math.round(n);
  const key = `${c}_to_inr`;
  const r = rates && Number(rates[key]);
  if (r > 0) return Math.round(n * r);
  const fallback = { usd: 83, aed: 22.6, eur: 90, gbp: 105, cad: 60, aud: 55, sar: 22 };
  const mult = fallback[c];
  if (mult) return Math.round(n * mult);
  return Math.round(n);
}

const getPaymentMode = (enrollment) => {
  const method = enrollment.payment_method || enrollment.payment?.payment_method || '';
  if (['gpay', 'cash', 'bank', 'exly', 'other'].includes(method)) return method;
  if (method === 'stripe') return 'stripe';
  if (method === 'manual_proof') return 'manual_proof';
  if (method === 'india_bank') return 'india_bank';
  if (method === 'exly') return 'india_exly';
  if (method === 'razorpay') return 'razorpay';
  if (enrollment.payment?.payment_provider === 'manual') {
    return method || 'cash';
  }
  const status = enrollment.status || '';
  if (status.includes('india_payment')) return 'india_bank';
  const sid = String(enrollment.payment?.stripe_session_id || enrollment.stripe_session_id || '');
  if (enrollment.payment?.payment_provider === 'razorpay' || sid.startsWith('rz_')) return 'razorpay';
  if (sid.startsWith('cs_')) return 'stripe';
  if (enrollment.is_india_alt) return 'manual_proof';
  if (enrollment.payment?.amount === 0 || enrollment.total === 0) return 'free';
  if (enrollment.payment && String(enrollment.payment.currency || enrollment.currency || '').toLowerCase() === 'inr') {
    return 'razorpay';
  }
  if (enrollment.payment) return 'stripe';
  return null;
};

const EnrollmentsTab = () => {
  const { toast } = useToast();
  const [enrollments, setEnrollments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [expandedId, setExpandedId] = useState(null);
  /** summary = checkout; participants = per person; program_analytics = roster+Σ; program_three_month = 3-mo tier by calendar month. */
  const [viewMode, setViewMode] = useState('summary');
  const [participantRows, setParticipantRows] = useState([]);
  const [loadingParticipants, setLoadingParticipants] = useState(false);
  /** null = all programs (no title filter); string[] = only those program titles */
  const [selectedProgramTitles, setSelectedProgramTitles] = useState(null);
  /** null = all batches; string[] = programBatchWindowKey values */
  const [selectedBatchKeys, setSelectedBatchKeys] = useState(null);
  const [paidOnlyReport, setPaidOnlyReport] = useState(false);
  const [participantSearch, setParticipantSearch] = useState('');
  const [autoReport, setAutoReport] = useState({
    enrollment_auto_report_enabled: false,
    enrollment_auto_report_emails: '',
    enrollment_auto_report_interval_hours: 24,
    enrollment_auto_report_paid_only: true,
    enrollment_auto_report_last_sent_at: '',
  });
  const [savingReport, setSavingReport] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);
  /** Flat map e.g. { usd_to_inr, aed_to_inr } for admin INR column */
  const [fxRates, setFxRates] = useState({});
  const [originFilter, setOriginFilter] = useState('all');
  const [columnVisibility, setColumnVisibility] = useState(loadColumnVisibility);
  const [programBatchColumnFilters, setProgramBatchColumnFilters] = useState({});
  const [syncingEnrollmentId, setSyncingEnrollmentId] = useState(null);

  useEffect(() => {
    if (viewMode !== 'program_analytics') setProgramBatchColumnFilters({});
  }, [viewMode]);

  useEffect(() => {
    setColumnVisibility((prev) => ({
      summary: ensureAtLeastOneVisible(prev.summary, SUMMARY_COLUMN_DEFS),
      participants: ensureAtLeastOneVisible(prev.participants, PARTICIPANT_COLUMN_DEFS),
      programBatch: ensureAtLeastOneVisible(prev.programBatch, PROGRAM_BATCH_COLUMN_DEFS),
      programThreeMo: ensureAtLeastOneVisible(prev.programThreeMo || {}, THREE_MO_MONTHLY_COLUMN_DEFS),
    }));
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(ENROLL_COLS_STORAGE_KEY, JSON.stringify(columnVisibility));
    } catch {
      /* ignore */
    }
  }, [columnVisibility]);

  useEffect(() => { loadEnrollments(); }, []);

  useEffect(() => {
    axios
      .get(`${API}/currency/exchange-rates`)
      .then((r) => {
        const raw = r.data?.rates;
        if (raw && typeof raw === 'object') setFxRates(raw);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    axios.get(`${API}/settings`)
      .then((r) => {
        const d = r.data || {};
        setAutoReport({
          enrollment_auto_report_enabled: !!d.enrollment_auto_report_enabled,
          enrollment_auto_report_emails: d.enrollment_auto_report_emails || '',
          enrollment_auto_report_interval_hours: Math.min(168, Math.max(6, Number(d.enrollment_auto_report_interval_hours) || 24)),
          enrollment_auto_report_paid_only: d.enrollment_auto_report_paid_only !== false,
          enrollment_auto_report_last_sent_at: d.enrollment_auto_report_last_sent_at || '',
        });
      })
      .catch(() => {});
  }, []);

  const loadParticipantReport = async () => {
    setLoadingParticipants(true);
    try {
      const r = await axios.get(`${API}/india-payments/admin/enrollments/participant-rows`, {
        params: { paid_completed_only: paidOnlyReport },
      });
      setParticipantRows(Array.isArray(r.data) ? r.data : []);
    } catch {
      toast({ title: 'Failed to load participant report', variant: 'destructive' });
    } finally {
      setLoadingParticipants(false);
    }
  };

  useEffect(() => {
    if (viewMode === 'participants' || viewMode === 'program_analytics' || viewMode === 'program_three_month') {
      loadParticipantReport();
    }
  }, [viewMode, paidOnlyReport]);

  const loadEnrollments = async () => {
    try {
      const [enrollRes, sponsorRes] = await Promise.all([
        axios.get(`${API}/india-payments/admin/enrollments`),
        axios.get(`${API}/payments/transactions?item_type=sponsor`).catch(() => ({ data: [] })),
      ]);

      // Transform paid sponsor transactions into enrollment-shaped objects
      const sponsorRows = (sponsorRes.data || [])
        .filter((tx) => {
          const st = String(tx.payment_status || '').toLowerCase();
          return st === 'paid' || st === 'complete' || st === 'completed';
        })
        .map((tx) => ({
          id: tx.id || tx.stripe_session_id,
          _isSponsor: true,
          status: tx.payment_status || 'paid',
          booker_name: tx.anonymous ? 'Anonymous' : (tx.donor_name || tx.customer_name || '—'),
          booker_email: tx.anonymous ? '' : (tx.donor_email || tx.customer_email || ''),
          item_title: tx.item_title || 'Shine a Light Contribution',
          item_type: 'sponsor',
          invoice_number: tx.invoice_number || '',
          created_at: tx.paid_at || tx.created_at,
          paid_at: tx.paid_at,
          payment: {
            amount: tx.amount,
            currency: tx.currency || 'usd',
            stripe_session_id: tx.stripe_session_id,
          },
          payment_method: 'stripe',
          participant_count: 1,
          participants: [],
          enrollment_origin: 'web',
          _donor_message: tx.donor_message || tx.message || '',
          _anonymous: tx.anonymous,
        }));

      // Merge and sort by created_at descending
      const merged = [...enrollRes.data, ...sponsorRows].sort((a, b) => {
        const ta = new Date(a.created_at || 0).getTime();
        const tb = new Date(b.created_at || 0).getTime();
        return tb - ta;
      });

      setEnrollments(merged);
    } catch {
      toast({ title: 'Failed to load', variant: 'destructive' });
    } finally { setLoading(false); }
  };

  const syncEnrollmentPayment = async (enrollment, event) => {
    event?.stopPropagation();
    if (!enrollment?.id) return;
    setSyncingEnrollmentId(enrollment.id);
    try {
      const r = await axios.post(`${API}/india-payments/admin/enrollments/reconcile-payment`, {
        enrollment_id: enrollment.id,
        invoice_number: enrollment.invoice_number || undefined,
      });
      await loadEnrollments();
      const label = STATUS_MAP[r.data?.status]?.label || r.data?.status || 'Updated';
      toast({
        title: r.data?.status === 'completed' ? 'Payment synced — Completed' : `Payment sync: ${label}`,
        description: r.data?.stripe_paid
          ? 'Confirmed with Stripe.'
          : (r.data?.stripe_errors?.length
            ? r.data.stripe_errors.join(' · ')
            : (r.data?.sessions_checked?.length
              ? `Checked ${r.data.sessions_checked.length} Stripe session(s) — still not paid in Stripe.`
              : 'No Stripe session found to check.')),
        variant: r.data?.status === 'completed' ? 'default' : (r.data?.stripe_errors?.length ? 'destructive' : 'default'),
      });
    } catch (err) {
      toast({
        title: 'Could not sync payment',
        description: err.response?.data?.detail || err.message,
        variant: 'destructive',
      });
    } finally {
      setSyncingEnrollmentId(null);
    }
  };

  const handleExport = async () => {
    try {
      const r = await axios.get(`${API}/india-payments/admin/enrollments/export`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([r.data]));
      const a = document.createElement('a'); a.href = url;
      a.download = `enrollments_${new Date().toISOString().split('T')[0]}.xlsx`;
      a.click(); window.URL.revokeObjectURL(url);
      toast({ title: 'Excel downloaded!' });
    } catch { toast({ title: 'Export failed', variant: 'destructive' }); }
  };

  const saveAutoReportSettings = async () => {
    setSavingReport(true);
    try {
      const hrs = Math.min(168, Math.max(6, Number(autoReport.enrollment_auto_report_interval_hours) || 24));
      await axios.put(`${API}/settings`, {
        enrollment_auto_report_enabled: autoReport.enrollment_auto_report_enabled,
        enrollment_auto_report_emails: autoReport.enrollment_auto_report_emails.trim(),
        enrollment_auto_report_interval_hours: hrs,
        enrollment_auto_report_paid_only: autoReport.enrollment_auto_report_paid_only,
      });
      setAutoReport((prev) => ({ ...prev, enrollment_auto_report_interval_hours: hrs }));
      toast({ title: 'Automated report settings saved' });
    } catch {
      toast({ title: 'Save failed', variant: 'destructive' });
    } finally {
      setSavingReport(false);
    }
  };

  const sendReportTestNow = async () => {
    setSendingTest(true);
    try {
      const r = await axios.post(`${API}/admin/enrollment-report/send-now`);
      toast({ title: r.data?.message || 'Sent' });
    } catch (e) {
      toast({
        title: e.response?.data?.detail || 'Send failed — check emails & mail config',
        variant: 'destructive',
      });
    } finally {
      setSendingTest(false);
    }
  };

  const handleCleanExport = async () => {
    try {
      const r = await axios.get(`${API}/india-payments/admin/enrollments/clean-export`, {
        params: { paid_completed_only: paidOnlyReport },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([r.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `enrollments_by_participant_${new Date().toISOString().split('T')[0]}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast({ title: 'Participant report downloaded!' });
    } catch {
      toast({ title: 'Export failed', variant: 'destructive' });
    }
  };

  const filtered = useMemo(
    () =>
      enrollments.filter((e) => {
        const matchSearch =
          !search ||
          [e.id, e.booker_name, e.booker_email, e.item_title, e.phone, e.invoice_number]
            .filter(Boolean)
            .some((f) => f.toLowerCase().includes(search.toLowerCase()));
        const matchStatus = statusFilter === 'all' || getEffectiveEnrollmentStatus(e) === statusFilter;
        const mode = getPaymentMode(e);
        const matchPayment = paymentFilter === 'all' || mode === paymentFilter;
        const matchOrigin =
          originFilter === 'all' || checkoutChannelKey(e) === originFilter;
        return matchSearch && matchStatus && matchPayment && matchOrigin;
      }),
    [enrollments, search, statusFilter, paymentFilter, originFilter],
  );

  const statusCounts = {};
  enrollments.forEach(e => { const s = getEffectiveEnrollmentStatus(e) || 'pending'; statusCounts[s] = (statusCounts[s] || 0) + 1; });
  statusCounts.all = enrollments.length;

  const paymentCounts = {};
  enrollments.forEach(e => { const m = getPaymentMode(e) || 'unknown'; paymentCounts[m] = (paymentCounts[m] || 0) + 1; });

  /** Summary table: serial #, INR amounts, running total in INR (filtered order). */
  const summaryAnalyticsRows = useMemo(() => {
    let cumulativeInr = 0;
    return filtered.map((e, idx) => {
      const rawAmount = e.payment?.amount ?? e.dashboard_mixed_total ?? e.total ?? 0;
      const currency = e.payment?.currency || e.dashboard_mixed_currency || e.currency || 'inr';
      const amountInr = enrollmentAmountToInr(rawAmount, currency, fxRates);
      cumulativeInr += amountInr;
      return {
        enrollment: e,
        serial: idx + 1,
        amountInr,
        cumulativeInr,
        attendanceLabel: deriveCheckoutAttendanceLabel(e.participants),
        sourceCurrency: String(currency || '').toLowerCase() || 'inr',
      };
    });
  }, [filtered, fxRates]);

  const filteredParticipants = participantRows.filter((row) => {
    const matchOrigin =
      originFilter === 'all' || checkoutChannelKey(row) === originFilter;
    if (!matchOrigin) return false;
    if (!participantSearch.trim()) return true;
    const q = participantSearch.toLowerCase();
    return [
      row.participant_name,
      row.booker_name,
      row.booker_email,
      row.participant_email,
      row.phone,
      row.whatsapp,
      row.country,
      row.city,
      row.state,
      row.relationship,
      row.program,
      row.home_coming_year,
      row.invoice_number,
      row.enrollment_id,
      row.notify_enrollment,
      row.referral_source,
      row.referred_by_name,
      row.referred_by_email,
    ].filter(Boolean).some((f) => String(f).toLowerCase().includes(q));
  });

  const programBatchTitles = useMemo(() => {
    const set = new Set();
    participantRows.forEach((r) => {
      const full = (r.program || '').trim() || '(Untitled program)';
      set.add(programTitleWithoutBatchSuffix(full));
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [participantRows]);

  useEffect(() => {
    if (viewMode !== 'program_analytics' && viewMode !== 'program_three_month') return;
    if (programBatchTitles.length === 0) return;
    setSelectedProgramTitles((prev) => {
      if (prev == null) return null;
      const next = prev.filter((t) => programBatchTitles.includes(t));
      return next.length === 0 ? null : next;
    });
  }, [viewMode, programBatchTitles]);

  useEffect(() => {
    if (viewMode !== 'program_analytics' && viewMode !== 'program_three_month') return;
    setSelectedBatchKeys(null);
  }, [viewMode, selectedProgramTitles]);

  const programBatchWindowOptions = useMemo(() => {
    if (viewMode !== 'program_analytics' && viewMode !== 'program_three_month') return [];
    const map = new Map();
    participantRows.forEach((row) => {
      const filterKey = programTitleWithoutBatchSuffix((row.program || '').trim() || '(Untitled program)');
      if (
        selectedProgramTitles != null &&
        selectedProgramTitles.length > 0 &&
        !selectedProgramTitles.includes(filterKey)
      ) {
        return;
      }
      if (originFilter !== 'all' && checkoutChannelKey(row) !== originFilter) {
        return;
      }
      const key = programBatchWindowKey(row);
      map.set(key, programBatchWindowLabel(key));
    });
    return [...map.entries()].sort((a, b) => {
      if (a[0] === PROGRAM_BATCH_NO_DATES_KEY) return 1;
      if (b[0] === PROGRAM_BATCH_NO_DATES_KEY) return -1;
      return a[1].localeCompare(b[1]);
    });
  }, [participantRows, selectedProgramTitles, originFilter, viewMode]);

  useEffect(() => {
    if (viewMode !== 'program_analytics' && viewMode !== 'program_three_month') return;
    if (programBatchWindowOptions.length === 0) return;
    setSelectedBatchKeys((prev) => {
      if (prev == null) return null;
      const valid = new Set(programBatchWindowOptions.map(([k]) => k));
      const next = prev.filter((k) => valid.has(k));
      return next.length === 0 ? null : next;
    });
  }, [viewMode, programBatchWindowOptions]);

  const programBatchBaseRows = useMemo(() => {
    if (viewMode !== 'program_analytics' && viewMode !== 'program_three_month') return [];
    return participantRows.filter((row) => {
      const title = (row.program || '').trim() || '(Untitled program)';
      const filterKey = programTitleWithoutBatchSuffix(title);
      if (
        selectedProgramTitles != null &&
        selectedProgramTitles.length > 0 &&
        !selectedProgramTitles.includes(filterKey)
      ) {
        return false;
      }
      if (originFilter !== 'all' && checkoutChannelKey(row) !== originFilter) {
        return false;
      }
      if (selectedBatchKeys != null && selectedBatchKeys.length > 0) {
        if (!selectedBatchKeys.includes(programBatchWindowKey(row))) return false;
      }
      if (!participantSearch.trim()) return true;
      const q = participantSearch.toLowerCase();
      return [
        row.participant_name,
        row.participant_email,
        row.invoice_number,
        row.enrollment_id,
        row.portal_cohort,
        row.chosen_start_date,
        row.chosen_end_date,
        formatProgramYmd(row.chosen_start_date),
        formatProgramYmd(row.chosen_end_date),
        row.tier_label,
        row.home_coming_year,
        row.paid_at,
        formatEnrollReportDateTime(row.paid_at),
      ].filter(Boolean).some((f) => String(f).toLowerCase().includes(q));
    });
  }, [participantRows, selectedProgramTitles, selectedBatchKeys, participantSearch, originFilter, viewMode]);

  const programBatchColumnFilteredRows = useMemo(() => {
    if (viewMode !== 'program_analytics') return [];
    return programBatchBaseRows.filter((row) =>
      programBatchPassesColumnFilters(row, programBatchColumnFilters, fxRates),
    );
  }, [programBatchBaseRows, programBatchColumnFilters, fxRates, viewMode]);

  const programBatchFilterOptionRowsByCol = useMemo(() => {
    const out = {};
    for (const def of PROGRAM_BATCH_COLUMN_DEFS) {
      if (PROGRAM_BATCH_NON_FILTERABLE_COLS.has(def.id)) continue;
      out[def.id] = rowsForProgramBatchFilterOptions(
        programBatchBaseRows,
        programBatchColumnFilters,
        def.id,
        fxRates,
      );
    }
    return out;
  }, [programBatchBaseRows, programBatchColumnFilters, fxRates]);

  const programBatchColumnFilterActiveCount = useMemo(
    () => Object.values(programBatchColumnFilters).filter((s) => s != null).length,
    [programBatchColumnFilters],
  );

  const programBatchFilterLabel = useMemo(() => {
    if (programBatchTitles.length === 0) return '—';
    if (selectedProgramTitles == null) return 'All programs';
    if (selectedProgramTitles.length === 0) return 'All programs';
    if (selectedProgramTitles.length === 1) {
      const t = selectedProgramTitles[0];
      return t.length > 42 ? `${t.slice(0, 40)}…` : t;
    }
    return `${selectedProgramTitles.length} programs`;
  }, [programBatchTitles.length, selectedProgramTitles]);

  const programBatchWindowFilterLabel = useMemo(() => {
    if (programBatchWindowOptions.length === 0) return '—';
    if (selectedBatchKeys == null) return 'All batches';
    if (selectedBatchKeys.length === 0) return 'All batches';
    if (selectedBatchKeys.length === 1) {
      const label =
        programBatchWindowOptions.find(([k]) => k === selectedBatchKeys[0])?.[1] ||
        programBatchWindowLabel(selectedBatchKeys[0]);
      return label.length > 36 ? `${label.slice(0, 34)}…` : label;
    }
    return `${selectedBatchKeys.length} batches`;
  }, [programBatchWindowOptions, selectedBatchKeys]);

  const programBatchCsvSlug = useMemo(() => {
    if (selectedProgramTitles == null || selectedProgramTitles.length === 0) return 'all_programs';
    if (selectedProgramTitles.length === 1) {
      return selectedProgramTitles[0].replace(/[^\w\-]+/g, '_').slice(0, 60);
    }
    return `multi_${selectedProgramTitles.length}_programs`;
  }, [selectedProgramTitles]);

  const threeMonthMonthlyRows = useMemo(() => {
    if (viewMode !== 'program_three_month') return [];
    const base = programBatchBaseRows.filter((row) => {
      const it = String(row.item_type || '').toLowerCase();
      if (it !== 'program') return false;
      if (!row.is_three_month_tier) return false;
      return !!(row.chosen_start_date && row.chosen_end_date);
    });
    const exploded = [];
    base.forEach((row) => {
      const months = calendarMonthsBetweenInclusive(row.chosen_start_date, row.chosen_end_date);
      months.forEach((mk) => {
        exploded.push({
          ...row,
          eligibility_month: mk,
          eligibility_month_label: formatEligibilityMonthLabel(mk),
          _explodeKey: `${row.enrollment_id}-${row.participant_index}-${mk}`,
        });
      });
    });
    exploded.sort((a, b) => {
      const c = String(a.eligibility_month || '').localeCompare(String(b.eligibility_month || ''));
      if (c !== 0) return c;
      return String(a.participant_name || '').localeCompare(String(b.participant_name || ''));
    });
    return exploded;
  }, [programBatchBaseRows, viewMode]);

  const threeMonthMonthCounts = useMemo(() => {
    const m = new Map();
    threeMonthMonthlyRows.forEach((r) => {
      const k = r.eligibility_month || '';
      if (!k) return;
      m.set(k, (m.get(k) || 0) + 1);
    });
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [threeMonthMonthlyRows]);

  const programBatchAnalyticsRows = useMemo(() => {
    const sorted = [...programBatchColumnFilteredRows].sort(
      (a, b) => parseReportDateMs(a.created_at) - parseReportDateMs(b.created_at),
    );
    let cumulativeInr = 0;
    return sorted.map((row, i) => {
      const pIdx = Number(row.participant_index);
      const countsForRunning = !Number.isFinite(pIdx) || pIdx === 1;
      const rawAmount = row.payment_amount;
      const currency = row.payment_currency;
      const amountInr = enrollmentAmountToInr(rawAmount, currency, fxRates);
      const contributionInr = countsForRunning ? amountInr : 0;
      cumulativeInr += contributionInr;
      return {
        row,
        serial: i + 1,
        amountInr,
        cumulativeInr,
        countsForRunning,
        sourceCurrency: String(currency || '').toLowerCase() || 'inr',
      };
    });
  }, [programBatchColumnFilteredRows, fxRates]);

  const visSummaryCols = useMemo(
    () => SUMMARY_COLUMN_DEFS.filter((d) => columnVisibility.summary[d.id] !== false),
    [columnVisibility.summary],
  );
  const summaryColWeightSum = useMemo(
    () => Math.max(1, visSummaryCols.reduce((s, d) => s + d.weight, 0)),
    [visSummaryCols],
  );

  const visParticipantCols = useMemo(
    () => PARTICIPANT_COLUMN_DEFS.filter((d) => columnVisibility.participants[d.id] !== false),
    [columnVisibility.participants],
  );

  const visProgramBatchCols = useMemo(
    () => PROGRAM_BATCH_COLUMN_DEFS.filter((d) => columnVisibility.programBatch[d.id] !== false),
    [columnVisibility.programBatch],
  );
  const programBatchWeightSum = useMemo(
    () => Math.max(1, visProgramBatchCols.reduce((s, d) => s + d.weight, 0)),
    [visProgramBatchCols],
  );

  const visProgramThreeMoCols = useMemo(() => {
    const vis = columnVisibility.programThreeMo || defaultsFromColumnDefs(THREE_MO_MONTHLY_COLUMN_DEFS);
    return THREE_MO_MONTHLY_COLUMN_DEFS.filter((d) => vis[d.id] !== false);
  }, [columnVisibility.programThreeMo]);
  const programThreeMoWeightSum = useMemo(
    () => Math.max(1, visProgramThreeMoCols.reduce((s, d) => s + d.weight, 0)),
    [visProgramThreeMoCols],
  );

  const downloadProgramBatchCsv = () => {
    if (programBatchAnalyticsRows.length === 0) return;
    const headers = [
      '#',
      'Participant',
      'Age',
      'Gender',
      'City',
      'Country',
      'Batch (program start, DD-MON-YYYY)',
      'Catalog program (Mongo)',
      'Home Coming year',
      'Tier',
      'Start (DD-MON-YYYY)',
      'End (DD-MON-YYYY)',
      'Mode',
      'Origin',
      'Pay',
      'Status',
      'Paid when',
      'Amount',
      'Currency',
      'Amount INR',
      'Running total INR',
      'Counts in running total',
      'Invoice',
      'Enrollment ID',
    ];
    const lines = [headers.join(',')];
    programBatchAnalyticsRows.forEach(
      ({ row, serial, amountInr, cumulativeInr, countsForRunning }) => {
        const cur = (row.payment_currency || '').toUpperCase();
        const amt = row.payment_amount;
        const esc = (v) => {
          const s = v == null ? '' : String(v);
          if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
          return s;
        };
        lines.push(
          [
            serial,
            esc(row.participant_name),
            esc(row.age),
            esc(row.gender),
            esc(row.city),
            esc(row.country),
            esc(formatProgramYmd(row.chosen_start_date)),
            esc(row.catalog_program_title),
            esc(row.home_coming_year),
            esc(row.tier_label),
            esc(formatProgramYmd(row.chosen_start_date)),
            esc(formatProgramYmd(row.chosen_end_date)),
            esc(participantAttendanceLabel(row.attendance_mode)),
            esc(checkoutChannelLabel(row)),
            esc(getProgramBatchFilterValue(row, 'pay', fxRates)),
            esc(row.enrollment_status || row.payment_status),
            esc(formatEnrollReportDateTime(row.paid_at)),
            amt > 0 ? String(amt) : '0',
            esc(cur),
            amountInr,
            cumulativeInr,
            countsForRunning ? 'yes' : 'no',
            esc(row.invoice_number),
            esc(row.enrollment_id),
          ].join(','),
        );
      },
    );
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `program_batch_${programBatchCsvSlug}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
    toast({ title: 'CSV downloaded' });
  };

  const handleProgramBatchExcel = async () => {
    if (programBatchAnalyticsRows.length === 0) return;
    try {
      const programs =
        selectedProgramTitles != null && selectedProgramTitles.length > 0
          ? selectedProgramTitles.join('|||')
          : '';
      const r = await axios.get(`${API}/india-payments/admin/enrollments/program-batch-export`, {
        params: {
          paid_completed_only: paidOnlyReport,
          programs,
          origin: originFilter === 'all' ? '' : originFilter,
          search: participantSearch.trim(),
        },
        responseType: 'blob',
      });
      const url = window.URL.createObjectURL(new Blob([r.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `program_batch_${programBatchCsvSlug}_${new Date().toISOString().split('T')[0]}.xlsx`;
      a.click();
      window.URL.revokeObjectURL(url);
      toast({ title: 'Program batch Excel downloaded' });
    } catch {
      toast({ title: 'Export failed', variant: 'destructive' });
    }
  };

  const downloadThreeMonthCsv = () => {
    if (threeMonthMonthlyRows.length === 0) return;
    const headers = [
      '#',
      'Eligibility month',
      'Month label',
      'Batch (program start, DD-MON-YYYY)',
      'Catalog program (Mongo)',
      'Tier',
      'Start (DD-MON-YYYY)',
      'End (DD-MON-YYYY)',
      'Participant',
      'City',
      'Country',
      'Mode',
      'Origin',
      'Invoice',
      'Enrollment ID',
    ];
    const lines = [headers.join(',')];
    const esc = (v) => {
      const s = v == null ? '' : String(v);
      if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
      return s;
    };
    threeMonthMonthlyRows.forEach((row, i) => {
      lines.push(
        [
          i + 1,
          esc(row.eligibility_month),
          esc(row.eligibility_month_label),
          esc(formatProgramYmd(row.chosen_start_date)),
          esc(row.catalog_program_title),
          esc(row.tier_label),
          esc(formatProgramYmd(row.chosen_start_date)),
          esc(formatProgramYmd(row.chosen_end_date)),
          esc(row.participant_name),
          esc(row.city),
          esc(row.country),
          esc(participantAttendanceLabel(row.attendance_mode)),
          esc(originLabel(row.enrollment_origin)),
          esc(row.invoice_number),
          esc(row.enrollment_id),
        ].join(','),
      );
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `program_3mo_monthly_${programBatchCsvSlug}_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    window.URL.revokeObjectURL(url);
    toast({ title: 'CSV downloaded' });
  };

  return (
    <div data-testid="enrollments-tab" className="w-full min-w-0 max-w-full">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="flex items-center gap-2">
          <FileSpreadsheet size={18} className="text-[#D4AF37]" />
          <h2 className="text-lg font-semibold text-gray-900">Enrollments</h2>
          <span className="text-xs bg-purple-100 text-purple-700 px-2 py-0.5 rounded-full font-medium">{enrollments.length}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-full border border-gray-200/90 p-0.5 bg-gray-50/90 shadow-sm">
            <button
              type="button"
              onClick={() => setViewMode('summary')}
              className={`flex items-center gap-1 text-[10px] px-3 py-1.5 rounded-full font-medium ${viewMode === 'summary' ? 'bg-white shadow text-purple-800' : 'text-gray-600'}`}
            >
              <Table2 size={12} /> By checkout
            </button>
            <button
              type="button"
              onClick={() => setViewMode('participants')}
              data-testid="enrollments-view-participants"
              className={`flex items-center gap-1 text-[10px] px-3 py-1.5 rounded-full font-medium ${viewMode === 'participants' ? 'bg-white shadow text-purple-800' : 'text-gray-600'}`}
            >
              <LayoutList size={12} /> By participant
            </button>
            <button
              type="button"
              onClick={() => setViewMode('program_analytics')}
              data-testid="enrollments-view-program-batch"
              className={`flex items-center gap-1 text-[10px] px-3 py-1.5 rounded-full font-medium ${viewMode === 'program_analytics' ? 'bg-white shadow text-purple-800' : 'text-gray-600'}`}
            >
              <ClipboardList size={12} /> Program batch
            </button>
            <button
              type="button"
              onClick={() => setViewMode('program_three_month')}
              data-testid="enrollments-view-program-3mo-monthly"
              className={`flex items-center gap-1 text-[10px] px-3 py-1.5 rounded-full font-medium ${viewMode === 'program_three_month' ? 'bg-white shadow text-purple-800' : 'text-gray-600'}`}
            >
              <ClipboardList size={12} /> 3-mo by month
            </button>
          </div>
          {viewMode === 'summary' ? (
            <button onClick={handleExport} data-testid="export-enrollments"
              className="flex items-center gap-1.5 text-[10px] px-4 py-2 rounded-full bg-green-600 text-white hover:bg-green-700 font-medium">
              <Download size={12} /> Full Excel
            </button>
          ) : viewMode === 'participants' ? (
            <button onClick={handleCleanExport} data-testid="export-enrollments-clean"
              className="flex items-center gap-1.5 text-[10px] px-4 py-2 rounded-full bg-green-600 text-white hover:bg-green-700 font-medium">
              <Download size={12} /> Participant Excel
            </button>
          ) : viewMode === 'program_three_month' ? (
            <button
              type="button"
              onClick={downloadThreeMonthCsv}
              disabled={threeMonthMonthlyRows.length === 0}
              data-testid="export-program-3mo-csv"
              className="flex items-center gap-1.5 text-[10px] px-4 py-2 rounded-full bg-green-600 text-white hover:bg-green-700 font-medium disabled:opacity-50"
            >
              <Download size={12} /> 3-mo CSV
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleProgramBatchExcel}
                disabled={programBatchAnalyticsRows.length === 0}
                data-testid="export-program-batch-excel"
                className="flex items-center gap-1.5 text-[10px] px-4 py-2 rounded-full bg-green-600 text-white hover:bg-green-700 font-medium disabled:opacity-50"
              >
                <Download size={12} /> Program Excel
              </button>
              <button
                type="button"
                onClick={downloadProgramBatchCsv}
                disabled={programBatchAnalyticsRows.length === 0}
                data-testid="export-program-batch-csv"
                className="flex items-center gap-1.5 text-[10px] px-4 py-2 rounded-full bg-white border border-green-600 text-green-700 hover:bg-green-50 font-medium disabled:opacity-50"
              >
                <Download size={12} /> Program CSV
              </button>
            </div>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="enrollments-column-picker"
                className="flex items-center gap-1 text-[10px] px-3 py-2 rounded-full border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 font-medium shadow-sm"
              >
                <Columns3 size={12} /> Columns
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 max-h-[min(24rem,70vh)] flex flex-col">
              <p className="text-[11px] font-semibold text-gray-800 mb-2 shrink-0">
                Visible columns ({columnPickerMeta(viewMode).title})
              </p>
              <div className="space-y-2 overflow-y-auto pr-1 flex-1 min-h-0">
                {columnPickerMeta(viewMode).defs.map((def) => {
                  const { vk, defs } = columnPickerMeta(viewMode);
                  return (
                    <label key={def.id} className="flex items-center gap-2 text-[11px] text-gray-700 cursor-pointer">
                      <Checkbox
                        checked={(columnVisibility[vk] || {})[def.id] !== false}
                        onCheckedChange={(v) =>
                          setColumnVisibility((prev) => {
                            const nextVis = { ...(prev[vk] || {}), [def.id]: v === true };
                            const remaining = defs.filter((d) => nextVis[d.id] !== false).length;
                            if (remaining < 1) return prev;
                            return { ...prev, [vk]: nextVis };
                          })
                        }
                      />
                      <span>{def.label || def.id}</span>
                    </label>
                  );
                })}
              </div>
              <button
                type="button"
                className="mt-3 text-[10px] text-violet-700 font-medium hover:underline shrink-0 text-left"
                onClick={() => {
                  const { vk, defs } = columnPickerMeta(viewMode);
                  setColumnVisibility((prev) => ({
                    ...prev,
                    [vk]: defaultsFromColumnDefs(defs),
                  }));
                }}
              >
                Reset this view to default
              </button>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      <details className="mb-4 rounded-xl border border-violet-200/80 bg-gradient-to-br from-violet-50/90 to-white shadow-sm group" data-testid="enrollment-auto-report">
        <summary className="cursor-pointer list-none flex items-center gap-2 px-4 py-3 text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
          <Mail size={16} className="text-violet-700 shrink-0" />
          <span>Automated enrollment reports</span>
          <span className="text-xs font-normal text-violet-600/80">— click to expand</span>
          <ChevronDown size={14} className="ml-auto text-gray-400 transition-transform group-open:rotate-180" />
        </summary>
        <div className="px-4 pb-4 pt-0 border-t border-violet-100/80">
        <p className="text-[11px] text-gray-600 mb-3 max-w-2xl pt-3">
          On a schedule, the server emails the same <strong>participant-level</strong> Excel as &quot;Participant Excel&quot; below.
          Uses your SMTP or Resend keys (Admin → API Keys). Check runs every hour; minimum gap between sends is 6 hours, maximum 1 week.
        </p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-center justify-between gap-2 rounded-md bg-white/80 border border-violet-100 px-3 py-2">
            <Label className="text-[11px] text-gray-700">Enable schedule</Label>
            <Switch
              checked={autoReport.enrollment_auto_report_enabled}
              onCheckedChange={(v) => setAutoReport((p) => ({ ...p, enrollment_auto_report_enabled: v }))}
              data-testid="enrollment-auto-report-enabled"
            />
          </div>
          <div className="sm:col-span-2">
            <Label className="text-[10px] text-gray-500">Email addresses (comma-separated)</Label>
            <Input
              className="text-xs h-9 mt-0.5"
              placeholder="you@example.com, ops@example.com"
              value={autoReport.enrollment_auto_report_emails}
              onChange={(e) => setAutoReport((p) => ({ ...p, enrollment_auto_report_emails: e.target.value }))}
              data-testid="enrollment-auto-report-emails"
            />
          </div>
          <div>
            <Label className="text-[10px] text-gray-500">Hours between sends (6–168)</Label>
            <Input
              type="number"
              min={6}
              max={168}
              className="text-xs h-9 mt-0.5"
              value={autoReport.enrollment_auto_report_interval_hours}
              onChange={(e) => setAutoReport((p) => ({ ...p, enrollment_auto_report_interval_hours: e.target.value }))}
            />
          </div>
          <div className="flex items-center gap-2 rounded-md bg-white/80 border border-violet-100 px-3 py-2">
            <input
              type="checkbox"
              id="auto-report-paid-only"
              className="rounded border-gray-300"
              checked={autoReport.enrollment_auto_report_paid_only}
              onChange={(e) => setAutoReport((p) => ({ ...p, enrollment_auto_report_paid_only: e.target.checked }))}
            />
            <label htmlFor="auto-report-paid-only" className="text-[11px] text-gray-700 cursor-pointer">
              Paid / completed rows only
            </label>
          </div>
          <div className="text-[10px] text-gray-500 flex items-end">
            {autoReport.enrollment_auto_report_last_sent_at
              ? `Last sent: ${formatDateTimeDMonYyyyUpper(autoReport.enrollment_auto_report_last_sent_at)}`
              : 'Last sent: —'}
          </div>
        </div>
        <div className="flex flex-wrap gap-2 mt-3">
          <button
            type="button"
            onClick={saveAutoReportSettings}
            disabled={savingReport}
            className="text-[10px] px-4 py-2 rounded-full bg-violet-700 text-white hover:bg-violet-800 disabled:opacity-50 font-medium"
          >
            {savingReport ? 'Saving…' : 'Save automation'}
          </button>
          <button
            type="button"
            onClick={sendReportTestNow}
            disabled={sendingTest || !autoReport.enrollment_auto_report_emails.trim()}
            data-testid="enrollment-auto-report-send-now"
            className="text-[10px] px-4 py-2 rounded-full border border-violet-300 text-violet-800 hover:bg-violet-100 disabled:opacity-50 font-medium"
          >
            {sendingTest ? 'Sending…' : 'Send test now'}
          </button>
        </div>
        </div>
      </details>

      {viewMode === 'participants' && (
        <p className="text-[10px] text-gray-500 mb-2">
          One row per person; checkout total repeats for multi-seat bookings. Scroll the page to see all rows; use <strong>Columns</strong> to hide fields.
        </p>
      )}

      {(viewMode === 'program_analytics' || viewMode === 'program_three_month') && (
        <>
          {viewMode === 'program_analytics' && (
            <p className="text-[10px] text-gray-500 mb-2">
              <strong>Program batch:</strong> roster + running Σ (INR); each payment counted once (seat 1). Filter by program, batch window, and origin below; hide columns from the Columns button.{' '}
              <span className="text-gray-600">
                <strong>Program</strong> prefers the label the member saw at checkout (e.g. Home Coming Annual Program) when it was stored on the enrollment; the underlying catalog row may still be AWRP.
              </span>
            </p>
          )}
          {viewMode === 'program_three_month' && (
            <p className="text-[10px] text-gray-500 mb-2">
              <strong>3-month by month:</strong> program checkouts on the catalog <strong>3-month</strong> tier only. Each row is one participant for one calendar month overlapping the tier&apos;s{' '}
              <strong>start</strong> and <strong>end</strong> use <strong>DD-MON-YYYY</strong> (e.g. 3-MAY-2026). <strong>Batch</strong> is the program start date (same as Start).
            </p>
          )}
        </>
      )}

      {viewMode === 'participants' && (
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <label className="flex items-center gap-2 text-[11px] text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={paidOnlyReport}
              onChange={(ev) => setPaidOnlyReport(ev.target.checked)}
              className="rounded border-gray-300"
            />
            Paid / completed only
          </label>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[9px] text-gray-500 font-medium uppercase tracking-wide">Channel</span>
            {ORIGIN_FILTER_OPTIONS.map(({ k, label }) => (
              <button
                key={k}
                type="button"
                onClick={() => setOriginFilter(k)}
                className={`text-[9px] px-2 py-1 rounded-full ${
                  originFilter === k ? 'bg-slate-800 text-white' : 'bg-gray-100 text-gray-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <Input
              value={participantSearch}
              onChange={(e) => setParticipantSearch(e.target.value)}
              placeholder="Search participant, phone, program…"
              className="pl-9 text-xs h-9"
            />
          </div>
        </div>
      )}

      {(viewMode === 'program_analytics' || viewMode === 'program_three_month') && (
        <div className="flex flex-wrap items-center gap-3 mb-4">
          <label className="flex items-center gap-2 text-[11px] text-gray-700 cursor-pointer">
            <input
              type="checkbox"
              checked={paidOnlyReport}
              onChange={(ev) => setPaidOnlyReport(ev.target.checked)}
              className="rounded border-gray-300"
            />
            Paid / completed only
          </label>
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="text-[9px] text-gray-500 font-medium uppercase tracking-wide">Channel</span>
            {ORIGIN_FILTER_OPTIONS.map(({ k, label }) => (
              <button
                key={k}
                type="button"
                onClick={() => setOriginFilter(k)}
                className={`text-[9px] px-2 py-1 rounded-full ${
                  originFilter === k ? 'bg-slate-800 text-white' : 'bg-gray-100 text-gray-600'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-gray-600 whitespace-nowrap">Program</span>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  id="program-batch-select"
                  data-testid="program-batch-program-select"
                  className="flex items-center justify-between gap-2 text-xs border border-gray-200 rounded-lg px-3 py-2 bg-white min-w-[200px] max-w-md text-left hover:bg-gray-50"
                >
                  <span className="truncate text-gray-900">{programBatchFilterLabel}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] p-0" align="start">
                <div className="p-2 border-b border-gray-100 space-y-2">
                  <label className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-gray-50 cursor-pointer text-xs font-medium text-gray-900">
                    <Checkbox
                      checked={selectedProgramTitles == null}
                      onCheckedChange={(c) => {
                        if (c === true) setSelectedProgramTitles(null);
                        else if (programBatchTitles.length > 0) setSelectedProgramTitles([programBatchTitles[0]]);
                      }}
                    />
                    All programs
                  </label>
                  <button
                    type="button"
                    className="text-[10px] text-violet-700 hover:underline px-2 text-left disabled:opacity-40"
                    onClick={() => setSelectedProgramTitles([...programBatchTitles])}
                    disabled={programBatchTitles.length === 0}
                  >
                    Select every program in the list (then untick to narrow)
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto p-2 space-y-0.5">
                  {programBatchTitles.map((t) => {
                    const checked = selectedProgramTitles != null && selectedProgramTitles.includes(t);
                    return (
                      <label
                        key={t}
                        className="flex items-start gap-2 px-2 py-1.5 rounded-md hover:bg-gray-50 cursor-pointer text-[11px] text-gray-800 leading-snug"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(c) => {
                            if (c === true) {
                              setSelectedProgramTitles((prev) => {
                                if (prev == null) return [t];
                                if (prev.includes(t)) return prev;
                                return [...prev, t];
                              });
                            } else {
                              setSelectedProgramTitles((prev) => {
                                if (prev == null) return null;
                                const next = prev.filter((x) => x !== t);
                                return next.length === 0 ? null : next;
                              });
                            }
                          }}
                          className="mt-0.5"
                        />
                        <span className="break-words">{t}</span>
                      </label>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-gray-600 whitespace-nowrap">Batch</span>
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  id="program-batch-window-select"
                  data-testid="program-batch-window-select"
                  disabled={programBatchWindowOptions.length === 0}
                  className="flex items-center justify-between gap-2 text-xs border border-gray-200 rounded-lg px-3 py-2 bg-white min-w-[200px] max-w-md text-left hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <span className="truncate text-gray-900">{programBatchWindowFilterLabel}</span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-gray-500" aria-hidden />
                </button>
              </PopoverTrigger>
              <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] p-0" align="start">
                <div className="p-2 border-b border-gray-100 space-y-2">
                  <label className="flex items-center gap-2 px-2 py-1.5 rounded-md hover:bg-gray-50 cursor-pointer text-xs font-medium text-gray-900">
                    <Checkbox
                      checked={selectedBatchKeys == null}
                      onCheckedChange={(c) => {
                        if (c === true) setSelectedBatchKeys(null);
                        else if (programBatchWindowOptions.length > 0) {
                          setSelectedBatchKeys([programBatchWindowOptions[0][0]]);
                        }
                      }}
                    />
                    All batches
                  </label>
                  <button
                    type="button"
                    className="text-[10px] text-violet-700 hover:underline px-2 text-left disabled:opacity-40"
                    onClick={() => setSelectedBatchKeys(programBatchWindowOptions.map(([k]) => k))}
                    disabled={programBatchWindowOptions.length === 0}
                  >
                    Select every batch in the list (then untick to narrow)
                  </button>
                </div>
                <div className="max-h-60 overflow-y-auto p-2 space-y-0.5">
                  {programBatchWindowOptions.map(([key, label]) => {
                    const checked = selectedBatchKeys != null && selectedBatchKeys.includes(key);
                    return (
                      <label
                        key={key}
                        className="flex items-start gap-2 px-2 py-1.5 rounded-md hover:bg-gray-50 cursor-pointer text-[11px] text-gray-800 leading-snug"
                      >
                        <Checkbox
                          checked={checked}
                          onCheckedChange={(c) => {
                            if (c === true) {
                              setSelectedBatchKeys((prev) => {
                                if (prev == null) return [key];
                                if (prev.includes(key)) return prev;
                                return [...prev, key];
                              });
                            } else {
                              setSelectedBatchKeys((prev) => {
                                if (prev == null) return null;
                                const next = prev.filter((x) => x !== key);
                                return next.length === 0 ? null : next;
                              });
                            }
                          }}
                          className="mt-0.5"
                        />
                        <span className="break-words">{label}</span>
                      </label>
                    );
                  })}
                </div>
              </PopoverContent>
            </Popover>
          </div>
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
            <Input
              value={participantSearch}
              onChange={(e) => setParticipantSearch(e.target.value)}
              placeholder="Filter by name, email, invoice…"
              className="pl-9 text-xs h-9"
            />
          </div>
          {viewMode === 'program_analytics' && programBatchColumnFilterActiveCount > 0 && (
            <button
              type="button"
              onClick={() => setProgramBatchColumnFilters({})}
              className="text-[11px] font-medium text-[#1b5e20] underline-offset-2 hover:underline whitespace-nowrap"
            >
              Clear {programBatchColumnFilterActiveCount} column filter
              {programBatchColumnFilterActiveCount === 1 ? '' : 's'}
            </button>
          )}
          {viewMode === 'program_analytics' && programBatchAnalyticsRows.length > 0 && (
            <span className="text-[11px] text-gray-500">
              {programBatchAnalyticsRows.length} row{programBatchAnalyticsRows.length !== 1 ? 's' : ''} · Last Σ{' '}
              <span className="font-semibold text-violet-900 tabular-nums">
                ₹
                {programBatchAnalyticsRows[programBatchAnalyticsRows.length - 1].cumulativeInr.toLocaleString(
                  'en-IN',
                )}
              </span>
            </span>
          )}
          {viewMode === 'program_three_month' && threeMonthMonthlyRows.length > 0 && (
            <span className="text-[10px] text-gray-600 max-w-xl leading-snug">
              <span className="font-medium text-gray-800">{threeMonthMonthlyRows.length}</span> eligibility row
              {threeMonthMonthlyRows.length !== 1 ? 's' : ''}
              {threeMonthMonthCounts.length > 0 ? (
                <>
                  {' '}
                  ·{' '}
                  <span className="font-mono">{threeMonthMonthCounts.map(([k, n]) => `${k}: ${n}`).join(' · ')}</span>
                </>
              ) : null}
            </span>
          )}
        </div>
      )}

      {/* Search + Filters (summary) */}
      {viewMode === 'summary' && (
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <div className="relative flex-1 min-w-[160px] max-w-md">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
          <Input value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search name, email, phone, invoice..." className="pl-9 text-xs h-9" />
        </div>

        {/* Status filter */}
        <div className="flex gap-1 flex-wrap">
          {['all', 'completed', 'paid', 'checkout_started', 'otp_verified', 'india_payment_proof_submitted', 'pending'].map(k => {
            const count = statusCounts[k] || 0;
            if (k !== 'all' && count === 0) return null;
            const label = k === 'all' ? 'All' : (STATUS_MAP[k]?.label || k);
            return (
              <button key={k} onClick={() => setStatusFilter(k)}
                className={`text-[9px] px-2.5 py-1 rounded-full transition-colors ${statusFilter === k ? 'bg-[#D4AF37] text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
                {label} ({count})
              </button>
            );
          })}
        </div>

        {/* Payment mode filter */}
        <div className="flex gap-1">
          <button onClick={() => setPaymentFilter('all')}
            className={`text-[9px] px-2.5 py-1 rounded-full ${paymentFilter === 'all' ? 'bg-[#5D3FD3] text-white' : 'bg-gray-100 text-gray-600'}`}>
            All modes
          </button>
          {Object.entries(PAYMENT_MODE_MAP).map(([k, v]) => (
            paymentCounts[k] > 0 && (
              <button key={k} onClick={() => setPaymentFilter(k)}
                className={`text-[9px] px-2.5 py-1 rounded-full flex items-center gap-1 ${paymentFilter === k ? 'bg-[#5D3FD3] text-white' : 'bg-gray-100 text-gray-600'}`}>
                <v.icon size={9} /> {v.label} ({paymentCounts[k]})
              </button>
            )
          ))}
        </div>

        <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto">
          <span className="text-[9px] text-gray-500 font-medium uppercase tracking-wide">Channel</span>
          {ORIGIN_FILTER_OPTIONS.map(({ k, label }) => (
            <button
              key={k}
              type="button"
              onClick={() => setOriginFilter(k)}
              className={`text-[9px] px-2.5 py-1 rounded-full transition-colors ${
                originFilter === k ? 'bg-slate-800 text-white' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      )}

      {viewMode === 'summary' && loading ? (
        <div className="text-center py-12 text-gray-400 text-sm">Loading...</div>
      ) : viewMode === 'summary' && filtered.length === 0 ? (
        <div className="text-center py-12 text-gray-400 text-sm">No enrollments found</div>
      ) : viewMode === 'summary' ? (
        <div className={ENROLL_TABLE_CARD_CLASS} data-testid="enrollments-summary-table-wrap">
          <p className="text-[10px] text-gray-600 px-3 py-2.5 bg-gradient-to-r from-gray-50 to-white border-b border-gray-100 leading-relaxed">
            <strong className="text-gray-800">INR columns</strong> use checkout currency and exchange rates when available. Scroll the page to see all rows; show or hide fields with <strong>Columns</strong>.
          </p>
          <div className={ENROLL_TABLE_INNER_CLASS}>
            <table className="w-full table-fixed border-collapse text-[10px] sm:text-[11px]">
              <colgroup>
                {visSummaryCols.map((d) => (
                  <col key={d.id} style={{ width: `${(d.weight / summaryColWeightSum) * 100}%` }} />
                ))}
              </colgroup>
              <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-100">
                <tr>
                  {visSummaryCols.map((d) => (
                    <th
                      key={d.id}
                      className={cn('px-1 sm:px-2 py-2 font-semibold text-gray-700', d.headClass)}
                      aria-label={d.id === 'expand' ? 'Expand row' : undefined}
                    >
                      {d.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
              {summaryAnalyticsRows.map(({ enrollment: e, serial, amountInr, cumulativeInr, attendanceLabel, sourceCurrency }) => {
                const effectiveStatus = getEffectiveEnrollmentStatus(e);
                const s = STATUS_MAP[effectiveStatus] || { label: effectiveStatus || 'Unknown', color: 'bg-gray-100 text-gray-600' };
                const mode = getPaymentMode(e);
                const modeInfo = mode ? PAYMENT_MODE_MAP[mode] : null;
                const ModeIcon = modeInfo?.icon || CreditCard;
                const isExpanded = expandedId === e.id;
                const rawAmount = e.payment?.amount ?? e.dashboard_mixed_total ?? e.total ?? 0;
                const currency = e.payment?.currency || e.dashboard_mixed_currency || e.currency || '';
                const payShort = mode ? (PAYMENT_MODE_SHORT[mode] || (modeInfo ? modeInfo.label.split(' ')[0] : mode)) : '—';
                const tc = 'px-1 sm:px-2 py-1.5 align-top min-w-0';
                const isSponsor = !!e._isSponsor;
                const isPayLink = isPaymentLinkEnrollment(e);

                return (
                  <React.Fragment key={e.id}>
                    <tr
                      className={`cursor-pointer transition-colors ${
                        isSponsor
                          ? 'bg-blue-50 border-l-4 border-blue-400 hover:bg-blue-100/70'
                          : isPayLink
                            ? 'bg-emerald-50/80 border-l-4 border-emerald-500 hover:bg-emerald-100/60'
                          : 'odd:bg-white even:bg-violet-50/30 hover:bg-amber-50/40'
                      }`}
                      onClick={() => setExpandedId(isExpanded ? null : e.id)}
                    >
                      {visSummaryCols.map((def) => {
                        switch (def.id) {
                          case 'serial':
                            return <td key={def.id} className={`${tc} text-gray-500 tabular-nums font-medium`}>{serial}</td>;
                          case 'invoice':
                            return (
                              <td key={def.id} className={`${tc} font-mono text-purple-800 font-medium break-all text-[9px] sm:text-[10px]`} title={e.invoice_number || e.id}>
                                {e.invoice_number || e.id?.slice(0, 8) || '-'}
                              </td>
                            );
                          case 'booker':
                            return (
                              <td key={def.id} className={tc}>
                                <p className="font-medium text-gray-900 leading-snug line-clamp-2" title={e.booker_name || ''}>{e.booker_name || '-'}</p>
                                <p className="text-gray-500 text-[9px] truncate" title={e.booker_email || ''}>{e.booker_email || ''}</p>
                              </td>
                            );
                          case 'program':
                            return (
                              <td key={def.id} className={tc}>
                                <div className="flex items-center gap-1 flex-wrap">
                                  {isSponsor && (
                                    <span className="inline-block text-[9px] px-1.5 py-0.5 rounded font-bold bg-blue-100 text-blue-700 flex-shrink-0">
                                      SPONSOR
                                    </span>
                                  )}
                                  {isPayLink && (
                                    <span className="inline-block text-[9px] px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800 flex-shrink-0">
                                      PAY LINK
                                    </span>
                                  )}
                                  {(() => {
                                    const titles = enrollmentProgramTitles(e);
                                    if (titles.length > 1) {
                                      return (
                                        <div className="text-left space-y-0.5" title={titles.join(' · ')}>
                                          {titles.map((t, ti) => (
                                            <p key={`${e.id}-prog-${ti}`} className="text-gray-800 leading-snug line-clamp-2 text-[9px] sm:text-[10px]">
                                              {ti + 1}. {t}
                                            </p>
                                          ))}
                                        </div>
                                      );
                                    }
                                    return (
                                      <p className="text-gray-800 leading-snug line-clamp-2" title={titles[0] || e.item_title || ''}>
                                        {titles[0] || e.item_title || '-'}
                                      </p>
                                    );
                                  })()}
                                </div>
                                {isSponsor && e._anonymous && (
                                  <p className="text-[9px] text-blue-500 mt-0.5">Anonymous</p>
                                )}
                                {!isSponsor && e.item_type ? <p className="text-gray-400 capitalize text-[9px] truncate">{e.item_type}</p> : null}
                                {!isSponsor && String(e.item_type || '').toLowerCase() === 'session' && (e.session_booking_date || e.session_booking_time) && (
                                  <p className="text-[9px] text-purple-700 mt-0.5 truncate" title={[e.session_booking_date, e.session_booking_time].filter(Boolean).join(' · ')}>
                                    {[e.session_booking_date, e.session_booking_time].filter(Boolean).join(' · ')}
                                  </p>
                                )}
                              </td>
                            );
                          case 'origin': {
                            const chBadge = checkoutChannelBadge(e);
                            return (
                              <td key={def.id} className={tc} title={checkoutChannelLabel(e)}>
                                <span className={`inline-block text-[9px] px-1.5 py-0.5 rounded-md font-medium ${chBadge.className}`}>
                                  {chBadge.label}
                                </span>
                              </td>
                            );
                          }
                          case 'pax':
                            return (
                              <td key={def.id} className={`${tc} text-center tabular-nums`}>
                                <span className="font-medium text-gray-900">{e.participant_count || e.participants?.length || 0}</span>
                              </td>
                            );
                          case 'attend':
                            return (
                              <td key={def.id} className={`${tc} text-gray-800 text-[9px] sm:text-[10px] leading-tight`} title={attendanceLabel}>
                                <span className="line-clamp-2 break-words">{attendanceLabel}</span>
                              </td>
                            );
                          case 'pay':
                            return (
                              <td key={def.id} className={tc}>
                                {modeInfo ? (
                                  <span className={`inline-flex items-center gap-0.5 text-[9px] px-1 py-0.5 rounded-md font-medium max-w-full ${modeInfo.color}`} title={modeInfo.label}>
                                    <ModeIcon size={10} className="shrink-0 opacity-80" />
                                    <span className="truncate min-w-0">{payShort}</span>
                                  </span>
                                ) : <span className="text-gray-400 text-[9px]">—</span>}
                              </td>
                            );
                          case 'status':
                            return (
                              <td key={def.id} className={tc}>
                                <span className={`inline-block text-[9px] px-1.5 py-0.5 rounded-md font-medium max-w-full truncate ${s.color}`} title={s.label}>{s.label}</span>
                              </td>
                            );
                          case 'date':
                            return (
                              <td
                                key={def.id}
                                className={`${tc} text-gray-600 text-[9px] sm:text-[10px] leading-tight max-w-[7.5rem]`}
                                title={e.created_at ? String(e.created_at) : ''}
                              >
                                {formatEnrollReportDateTime(e.created_at)}
                              </td>
                            );
                          case 'amtInr':
                            return (
                              <td key={def.id} className={`${tc} text-right font-medium text-gray-900 tabular-nums text-[10px] sm:text-[11px]`}>
                                {rawAmount > 0 ? (
                                  <span title={sourceCurrency !== 'inr' ? `Stored: ${String(currency || '').toUpperCase()}` : ''}>
                                    ₹{amountInr.toLocaleString('en-IN')}
                                  </span>
                                ) : (
                                  <span className="text-emerald-700 font-semibold">FREE</span>
                                )}
                              </td>
                            );
                          case 'runInr':
                            return (
                              <td key={def.id} className={`${tc} text-right font-semibold text-violet-900 tabular-nums text-[10px] sm:text-[11px]`}>
                                ₹{cumulativeInr.toLocaleString('en-IN')}
                              </td>
                            );
                          case 'expand':
                            return (
                              <td key={def.id} className={`${tc} text-center`}>
                                {isExpanded ? <ChevronUp size={14} className="text-gray-500 mx-auto" /> : <ChevronDown size={14} className="text-gray-500 mx-auto" />}
                              </td>
                            );
                          default:
                            return null;
                        }
                      })}
                    </tr>
                    {/* Expanded details */}
                    {isExpanded && (
                      <tr>
                        <td colSpan={Math.max(1, visSummaryCols.length)} className={`px-4 py-3 ${isSponsor ? 'bg-blue-50/60' : 'bg-gray-50'}`}>
                          {isSponsor ? (
                            <div className="space-y-2">
                              <div className="flex items-center gap-2 mb-1">
                                <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wide">Sponsorship Details</span>
                              </div>
                              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[10px]">
                                <div><span className="text-gray-400 block">Donor</span><span className="font-medium">{e._anonymous ? 'Anonymous' : (e.booker_name || '—')}</span></div>
                                <div><span className="text-gray-400 block">Email</span><span>{e._anonymous ? '—' : (e.booker_email || '—')}</span></div>
                                <div><span className="text-gray-400 block">Amount</span><span className="font-medium">{String(e.payment?.currency || '').toUpperCase()} {e.payment?.amount}</span></div>
                                <div><span className="text-gray-400 block">INR equivalent</span>₹{amountInr.toLocaleString('en-IN')}</div>
                                <div><span className="text-gray-400 block">Transaction ID</span><span className="font-mono truncate block max-w-[150px]">{e.payment?.stripe_session_id || e.id || '—'}</span></div>
                                <div><span className="text-gray-400 block">Invoice</span>{e.invoice_number || '—'}</div>
                                <div><span className="text-gray-400 block">Date</span>{e.paid_at ? formatDateTimeDMonYyyyUpper(e.paid_at) : '—'}</div>
                                <div><span className="text-gray-400 block">Anonymous</span>{e._anonymous ? 'Yes' : 'No'}</div>
                              </div>
                              {e._donor_message && (
                                <div className="mt-2 bg-blue-100/60 border border-blue-200 rounded-lg px-3 py-2 text-[10px]">
                                  <span className="text-blue-600 font-semibold block mb-0.5">Message from donor:</span>
                                  <span className="text-gray-700 italic">"{e._donor_message}"</span>
                                </div>
                              )}
                            </div>
                          ) : (
                          <div className="space-y-3">
                          {(enrollmentCartPricingLines(e).length > 0 || enrollmentProgramTitles(e).length > 1) && (
                            <div className="rounded-lg border border-violet-200 bg-violet-50/60 px-3 py-2 text-[10px]">
                              <span className="text-violet-800 font-semibold block mb-1">Programs in this checkout</span>
                              {enrollmentCartPricingLines(e).length > 0 ? (
                                <table className="w-full text-left border-collapse">
                                  <thead>
                                    <tr className="text-gray-500">
                                      <th className="font-medium pr-2 pb-1">Program</th>
                                      <th className="font-medium pr-2 pb-1 text-center">Seats</th>
                                      <th className="font-medium pr-2 pb-1 text-right">Line total</th>
                                      <th className="font-medium pb-1 text-right">Per seat</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {enrollmentCartPricingLines(e).map((line, ti) => (
                                      <tr key={`${e.id}-cart-price-${ti}`} className="text-gray-800 border-t border-violet-100/80">
                                        <td className="py-0.5 pr-2 align-top">
                                          {line.program_title || '—'}
                                          {line.estimated ? (
                                            <span className="block text-[9px] text-amber-700">est. from checkout total</span>
                                          ) : null}
                                        </td>
                                        <td className="py-0.5 pr-2 text-center tabular-nums">{line.participant_count || '—'}</td>
                                        <td className="py-0.5 pr-2 text-right tabular-nums font-medium">
                                          {formatCartMoney(line.amount, line.currency || currency)}
                                        </td>
                                        <td className="py-0.5 text-right tabular-nums text-gray-600">
                                          {cartLinePerSeatLabel(line, currency)}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              ) : (
                                <ul className="list-disc pl-4 space-y-0.5 text-gray-800">
                                  {enrollmentProgramTitles(e).map((t, ti) => (
                                    <li key={`${e.id}-cart-prog-${ti}`}>{t}</li>
                                  ))}
                                </ul>
                              )}
                              {(e.payment?.amount > 0 || e.dashboard_mixed_total > 0) && (
                                <p className="mt-1.5 text-[9px] text-gray-600 border-t border-violet-100 pt-1">
                                  Checkout paid:{' '}
                                  <strong>
                                    {formatCartMoney(
                                      e.payment?.amount ?? e.dashboard_mixed_total,
                                      e.payment?.currency || e.dashboard_mixed_currency || currency,
                                    )}
                                  </strong>
                                </p>
                              )}
                            </div>
                          )}
                          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[10px]">
                            <div><span className="text-gray-400 block">Enrollment ID</span><span className="font-mono">{e.id}</span></div>
                            <div><span className="text-gray-400 block">Checkout channel</span>{checkoutChannelLabel(e)}</div>
                            <div><span className="text-gray-400 block">Country</span>{e.booker_country || '-'}</div>
                            <div><span className="text-gray-400 block">Booker phone</span>{e.phone || '—'}</div>
                            <div><span className="text-gray-400 block">Stored currency</span>{(currency || '').toUpperCase() || '—'}</div>
                            <div><span className="text-gray-400 block">Amount (analytics INR)</span>₹{amountInr.toLocaleString('en-IN')}</div>
                            <div><span className="text-gray-400 block">Payment status</span>{e.payment?.payment_status || '—'}</div>
                            <div><span className="text-gray-400 block">Attendance (summary)</span>{attendanceLabel}</div>
                            <div><span className="text-gray-400 block">Tier</span>{e.tier_index != null ? `Tier ${e.tier_index + 1}` : '-'}</div>
                            <div><span className="text-gray-400 block">Promo Code</span>{e.promo_code || '-'}</div>
                            <div><span className="text-gray-400 block">Bank/Account</span>{e.bank_name || e.payment?.bank_name || '-'}</div>
                            <div><span className="text-gray-400 block">VPN Detected</span>{e.vpn_detected ? 'Yes' : 'No'}</div>
                            {String(e.item_type || '').toLowerCase() === 'session' && (e.session_booking_date || e.session_booking_time) && (
                              <>
                                <div><span className="text-gray-400 block">Session date</span>{e.session_booking_date || '—'}</div>
                                <div><span className="text-gray-400 block">Session time</span>{e.session_booking_time || '—'}</div>
                              </>
                            )}
                            <div><span className="text-gray-400 block">Stripe Session</span><span className="font-mono truncate block max-w-[150px]">{e.stripe_session_id || e.payment?.stripe_session_id || '-'}</span></div>
                            <div><span className="text-gray-400 block">Updated</span>{e.updated_at ? formatDateTimeDMonYyyyUpper(e.updated_at) : '-'}</div>
                          </div>
                          {getEffectiveEnrollmentStatus(e) === 'checkout_started' && (
                            <div className="flex items-center gap-2">
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 text-[10px]"
                                disabled={syncingEnrollmentId === e.id}
                                onClick={(ev) => syncEnrollmentPayment(e, ev)}
                              >
                                {syncingEnrollmentId === e.id ? 'Syncing…' : 'Sync payment from Stripe'}
                              </Button>
                              <span className="text-[9px] text-gray-500">Use if card was charged but status stayed on Checkout Started.</span>
                            </div>
                          )}
                          </div>
                          )}
                          {/* Participants — only for non-sponsor */}
                          {!isSponsor && e.participants?.length > 0 && (
                            <div className="mt-3">
                              <span className="text-[10px] text-gray-400 font-semibold">Participants:</span>
                              <div className="mt-1 space-y-1">
                                {e.participants.map((p, pi) => (
                                  <div key={pi} className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] bg-white rounded px-2 py-1 border">
                                    <span className="font-medium text-gray-900">{p.name || '-'}</span>
                                    {(p.program_title || p.programTitle) && (
                                      <span className="text-violet-800 font-medium">{p.program_title || p.programTitle}</span>
                                    )}
                                    {(() => {
                                      const seat = participantBookedSeatPrice(p, e);
                                      if (!seat) return null;
                                      return (
                                        <span className="text-gray-700 tabular-nums">
                                          {formatCartMoney(seat.amount, seat.currency || currency)}/seat
                                        </span>
                                      );
                                    })()}
                                    {p.age != null && p.age !== '' && <span className="text-gray-500">Age {p.age}</span>}
                                    <span className="text-gray-500">{p.email || ''}</span>
                                    <span className="text-gray-500">Ph {p.phone || '—'}</span>
                                    <span className="text-gray-500">WA {p.whatsapp || p.phone || '—'}</span>
                                    <span className="text-gray-400 capitalize">{p.attendance_mode || ''}</span>
                                    <span className="text-gray-400">{p.country || ''}</span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </React.Fragment>
                );
              })}
            </tbody>
          </table>
          </div>
        </div>
      ) : null}

      {/* Table — one row per participant */}
      {viewMode === 'participants' && (
        loadingParticipants ? (
          <div className="text-center py-12 text-gray-400 text-sm">Loading participant report…</div>
        ) : filteredParticipants.length === 0 ? (
          <div className="text-center py-12 text-gray-400 text-sm">No rows match this filter.</div>
        ) : (
          <div className={ENROLL_TABLE_CARD_CLASS} data-testid="enrollments-participant-table">
            <p className="text-[10px] text-gray-600 px-3 py-2 bg-gray-50/80 border-b border-gray-100">
              Truncated cells show full text on hover. Scroll the page for more rows.
            </p>
            <div className={ENROLL_TABLE_INNER_CLASS}>
              <table className="w-full table-fixed border-collapse text-[9px] sm:text-[10px]">
                <colgroup>
                  {visParticipantCols.map((d) => (
                    <col key={d.id} style={{ width: `${100 / Math.max(1, visParticipantCols.length)}%` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-100">
                  <tr>
                    {visParticipantCols.map((d) => (
                      <th
                        key={d.id}
                        className={cn(
                          'text-left px-1 sm:px-1.5 py-2 font-semibold text-gray-700',
                          ['name', 'wa', 'refBy'].includes(d.id) && 'leading-tight',
                        )}
                      >
                        {d.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredParticipants.map((row) => {
                    const cur = (row.payment_currency || '').toLowerCase();
                    const symbols = { inr: '\u20B9', aed: 'AED ', usd: '$' };
                    const sym = symbols[cur] || (cur ? `${cur.toUpperCase()} ` : '');
                    const amt = row.payment_amount;
                    const pTotal = Number(row.participant_total);
                    const pIdx = Number(row.participant_index);
                    let slot = '—';
                    if (Number.isFinite(pTotal) && pTotal > 1 && Number.isFinite(pIdx) && pIdx > 0) {
                      slot = `${pIdx}/${pTotal}`;
                    } else if (Number.isFinite(pIdx) && pIdx > 0) {
                      slot = String(pIdx);
                    }
                    const pc = 'px-1 sm:px-1.5 py-1.5 align-top min-w-0 break-words';
                    const isPayLink = isPaymentLinkEnrollment(row);
                    const originBadge = participantOriginBadge(row);
                    return (
                      <tr
                        key={`${row.enrollment_id}-${row.participant_index ?? row.participant_name}-${row.participant_email}`}
                        className={`transition-colors ${
                          isPayLink
                            ? 'bg-emerald-50/80 border-l-4 border-emerald-500 hover:bg-emerald-100/60'
                            : 'odd:bg-white even:bg-violet-50/25 hover:bg-amber-50/35'
                        }`}
                      >
                        {visParticipantCols.map((def) => {
                          switch (def.id) {
                            case 'slot':
                              return <td key={def.id} className={`${pc} text-gray-500 tabular-nums`}>{slot}</td>;
                            case 'name':
                              return <td key={def.id} className={`${pc} font-medium text-gray-900`} title={row.participant_name || ''}>{row.participant_name || '—'}</td>;
                            case 'relation':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.relationship}>{row.relationship || '—'}</td>;
                            case 'age':
                              return <td key={def.id} className={`${pc} text-gray-700 tabular-nums`}>{row.age !== '' && row.age != null ? row.age : '—'}</td>;
                            case 'gender':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.gender}>{row.gender || '—'}</td>;
                            case 'country':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.country}>{row.country || '—'}</td>;
                            case 'city':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.city}>{row.city || '—'}</td>;
                            case 'state':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.state}>{row.state || '—'}</td>;
                            case 'mode':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.attendance_mode}>{row.attendance_mode || '—'}</td>;
                            case 'notify':
                              return <td key={def.id} className={`${pc} text-gray-800`}>{row.notify_enrollment || '—'}</td>;
                            case 'email':
                              return <td key={def.id} className={`${pc} text-gray-600`} title={row.participant_email}>{row.participant_email || '—'}</td>;
                            case 'phone':
                              return <td key={def.id} className={`${pc} text-gray-600 font-mono`} title={row.phone}>{row.phone || '—'}</td>;
                            case 'wa':
                              return <td key={def.id} className={`${pc} text-gray-600 font-mono`} title={row.whatsapp}>{row.whatsapp || '—'}</td>;
                            case 'first':
                              return <td key={def.id} className={`${pc} text-gray-700`}>{row.is_first_time || '—'}</td>;
                            case 'ref':
                              return <td key={def.id} className={`${pc} text-gray-600`} title={row.referral_source}>{row.referral_source || '—'}</td>;
                            case 'refBy':
                              return <td key={def.id} className={`${pc} text-gray-600`} title={row.referred_by_name}>{row.referred_by_name || '—'}</td>;
                            case 'amt':
                              return (
                                <td key={def.id} className={`${pc} font-medium text-gray-900 tabular-nums`}>
                                  {amt > 0 ? `${sym}${Number(amt).toLocaleString()}` : '0'}
                                </td>
                              );
                            case 'cur':
                              return <td key={def.id} className={`${pc} uppercase text-gray-600`}>{cur || '—'}</td>;
                            case 'prog':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.program}>{row.program || '—'}</td>;
                            case 'hcYear':
                              return (
                                <td key={def.id} className={`${pc} text-gray-700 tabular-nums`} title={row.home_coming_year || ''}>
                                  {row.home_coming_year || '—'}
                                </td>
                              );
                            case 'booker':
                              return (
                                <td key={def.id} className={`${pc} text-gray-600`}>
                                  <span className="block" title={row.booker_name}>{row.booker_name || '—'}</span>
                                  <span className="block text-gray-400" title={row.booker_phone || ''}>{row.booker_phone || ''}</span>
                                </td>
                              );
                            case 'invoice':
                              return <td key={def.id} className={`${pc} font-mono text-purple-800 break-all`} title={row.invoice_number || ''}>{row.invoice_number || row.enrollment_id?.slice(0, 10) || '—'}</td>;
                            case 'origin':
                              return (
                                <td key={def.id} className={pc}>
                                  <span className={`inline-block text-[9px] px-1 py-0.5 rounded-md font-medium ${originBadge.className}`}>
                                    {originBadge.label}
                                  </span>
                                </td>
                              );
                            case 'status':
                              return <td key={def.id} className={`${pc} text-gray-700`} title={row.enrollment_status || row.payment_status}>{row.enrollment_status || row.payment_status || '—'}</td>;
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {viewMode === 'program_analytics' && (
        loadingParticipants ? (
          <div className="text-center py-12 text-gray-400 text-sm">Loading program data…</div>
        ) : programBatchTitles.length === 0 ? (
          <div className="text-center py-12 text-gray-400 text-sm">
            No participant rows loaded. Adjust filters or confirm enrollments exist.
          </div>
        ) : programBatchAnalyticsRows.length === 0 ? (
          <div className="text-center py-12 text-gray-400 text-sm">No rows for this program and filter.</div>
        ) : (
          <div className={ENROLL_TABLE_CARD_CLASS} data-testid="enrollments-program-batch-table">
            <p className="text-[10px] text-gray-600 px-3 py-2.5 bg-gray-50/80 border-b border-gray-100 leading-relaxed">
              Sorted by enrollment <strong>created</strong> (oldest first). <strong>Σ INR</strong> counts each checkout once (seat 1). Scroll for more rows.
            </p>
            <div className={ENROLL_TABLE_INNER_CLASS}>
              <table className="w-full table-fixed border-collapse text-[10px] sm:text-[11px]">
                <colgroup>
                  {visProgramBatchCols.map((d) => (
                    <col key={d.id} style={{ width: `${(d.weight / programBatchWeightSum) * 100}%` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-100">
                  <tr>
                    {visProgramBatchCols.map((d) => {
                      if (PROGRAM_BATCH_NON_FILTERABLE_COLS.has(d.id)) {
                        return (
                          <th key={d.id} className={cn('px-1 sm:px-2 py-2 font-semibold text-gray-700', d.headClass)}>
                            {d.label}
                          </th>
                        );
                      }
                      return (
                        <ProgramBatchFilterableTh
                          key={d.id}
                          colId={d.id}
                          title={d.label}
                          className={cn('px-1 sm:px-2 py-2 font-semibold text-gray-700', d.headClass)}
                          optionRows={programBatchFilterOptionRowsByCol[d.id] || []}
                          columnFilters={programBatchColumnFilters}
                          setColumnFilters={setProgramBatchColumnFilters}
                          fxRates={fxRates}
                        >
                          {d.label}
                        </ProgramBatchFilterableTh>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {programBatchAnalyticsRows.map(({ row, serial, amountInr, cumulativeInr, countsForRunning, sourceCurrency }) => {
                    const cur = (row.payment_currency || '').toLowerCase();
                    const symbols = { inr: '\u20B9', aed: 'AED ', usd: '$' };
                    const sym = symbols[cur] || (cur ? `${cur.toUpperCase()} ` : '');
                    const amt = row.payment_amount;
                    const pTotal = Number(row.participant_total);
                    const pIdx = Number(row.participant_index);
                    let seat = '—';
                    if (Number.isFinite(pTotal) && pTotal > 1 && Number.isFinite(pIdx) && pIdx > 0) {
                      seat = `${pIdx}/${pTotal}`;
                    } else if (Number.isFinite(pIdx) && pIdx > 0) {
                      seat = String(pIdx);
                    }
                    const st = (row.enrollment_status || row.payment_status || '—').toLowerCase();
                    const stInfo = STATUS_MAP[st] || { label: row.enrollment_status || row.payment_status || '—', color: 'bg-gray-100 text-gray-600' };
                    const bc = 'px-1 sm:px-2 py-1.5 align-top min-w-0';
                    const isPayLink = isPaymentLinkEnrollment(row);
                    const originBadge = participantOriginBadge(row);
                    const payMode = getParticipantPaymentMode(row);
                    const payModeInfo = payMode ? PAYMENT_MODE_MAP[payMode] : null;
                    const PayModeIcon = payModeInfo?.icon || CreditCard;
                    const payShort = payMode ? (PAYMENT_MODE_SHORT[payMode] || (payModeInfo ? payModeInfo.label.split(' ')[0] : payMode)) : null;
                    const manualTracked = isManuallyTrackedParticipantRow(row);
                    return (
                      <tr
                        key={`${row.enrollment_id}-${row.participant_index ?? row.participant_name}-${row.participant_email}-${serial}`}
                        className={`transition-colors ${countsForRunning ? '' : 'opacity-[0.92]'} ${
                          isPayLink
                            ? 'bg-emerald-50/80 border-l-4 border-emerald-500 hover:bg-emerald-100/60'
                            : 'odd:bg-white even:bg-violet-50/25 hover:bg-amber-50/35'
                        }`}
                      >
                        {visProgramBatchCols.map((def) => {
                          switch (def.id) {
                            case 'serial':
                              return <td key={def.id} className={`${bc} text-gray-500 tabular-nums`}>{serial}</td>;
                            case 'seat':
                              return (
                                <td key={def.id} className={`${bc} text-gray-500 tabular-nums text-[9px]`} title={countsForRunning ? 'Counts toward Σ' : 'Same checkout'}>
                                  {seat}
                                </td>
                              );
                            case 'name':
                              return (
                                <td key={def.id} className={`${bc} font-medium text-gray-900`} title={row.participant_name || ''}>
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {isPayLink && (
                                      <span className="inline-block text-[9px] px-1.5 py-0.5 rounded font-bold bg-emerald-100 text-emerald-800 flex-shrink-0">
                                        PAY LINK
                                      </span>
                                    )}
                                    <span>{row.participant_name || '—'}</span>
                                  </div>
                                </td>
                              );
                            case 'age':
                              return <td key={def.id} className={`${bc} text-gray-700 tabular-nums`}>{row.age !== '' && row.age != null ? row.age : '—'}</td>;
                            case 'gender':
                              return <td key={def.id} className={`${bc} text-gray-700`} title={row.gender}>{row.gender || '—'}</td>;
                            case 'city':
                              return <td key={def.id} className={`${bc} text-gray-700`} title={row.city}>{row.city || '—'}</td>;
                            case 'country':
                              return <td key={def.id} className={`${bc} text-gray-700`} title={row.country}>{row.country || '—'}</td>;
                            case 'cohort': {
                              const cohortTip = [
                                tierDatesSourceTip(row),
                                row.portal_cohort && `Cohort: ${row.portal_cohort}`,
                                row.chosen_start_date && `ISO: ${row.chosen_start_date}`,
                              ]
                                .filter(Boolean)
                                .join(' · ');
                              return (
                                <td key={def.id} className={`${bc} text-teal-900 font-mono text-[9px]`} title={cohortTip || ''}>
                                  {formatProgramYmd(row.chosen_start_date)}
                                </td>
                              );
                            }
                            case 'tier': {
                              const tip = [
                                row.catalog_program_title,
                                row.tier_label,
                                formatProgramYmd(row.chosen_start_date),
                                formatProgramYmd(row.chosen_end_date),
                              ]
                                .filter((x) => x && x !== '—')
                                .join(' · ');
                              return (
                                <td key={def.id} className={`${bc} text-gray-800 leading-tight`} title={tip}>
                                  {row.tier_label || row.catalog_program_title || '—'}
                                </td>
                              );
                            }
                            case 'progStart':
                              return (
                                <td
                                  key={def.id}
                                  className={`${bc} text-gray-700 text-[9px] font-mono`}
                                  title={[tierDatesSourceTip(row), row.catalog_program_title, row.chosen_start_date].filter(Boolean).join(' · ')}
                                >
                                  {formatProgramYmd(row.chosen_start_date)}
                                </td>
                              );
                            case 'progEnd':
                              return (
                                <td
                                  key={def.id}
                                  className={`${bc} text-gray-700 text-[9px] font-mono`}
                                  title={[row.catalog_program_title, row.chosen_end_date].filter(Boolean).join(' · ')}
                                >
                                  {formatProgramYmd(row.chosen_end_date)}
                                </td>
                              );
                            case 'mode':
                              return (
                                <td key={def.id} className={`${bc} text-gray-700 text-[9px] sm:text-[10px]`} title={participantAttendanceLabel(row.attendance_mode)}>
                                  {participantAttendanceLabel(row.attendance_mode)}
                                </td>
                              );
                            case 'origin':
                              return (
                                <td key={def.id} className={bc}>
                                  <span className={`inline-block text-[9px] px-1 py-0.5 rounded-md font-medium ${originBadge.className}`}>
                                    {originBadge.label}
                                  </span>
                                </td>
                              );
                            case 'pay':
                              return (
                                <td key={def.id} className={bc}>
                                  {payModeInfo ? (
                                    <span
                                      className={`inline-flex items-center gap-0.5 text-[9px] px-1 py-0.5 rounded-md font-medium max-w-full ${payModeInfo.color}`}
                                      title={manualTracked ? `${payModeInfo.label} (manually tracked)` : payModeInfo.label}
                                    >
                                      <PayModeIcon size={10} className="shrink-0 opacity-80" />
                                      <span className="truncate min-w-0">{payShort}</span>
                                    </span>
                                  ) : manualTracked ? (
                                    <span className="inline-block text-[9px] px-1 py-0.5 rounded-md font-medium bg-amber-100 text-amber-900" title="Manually tracked">
                                      Manual
                                    </span>
                                  ) : (
                                    <span className="text-gray-400 text-[9px]">—</span>
                                  )}
                                </td>
                              );
                            case 'status':
                              return (
                                <td key={def.id} className={bc}>
                                  <span className={`inline-block text-[9px] px-1 py-0.5 rounded-md font-medium max-w-full truncate ${stInfo.color}`} title={stInfo.label}>{stInfo.label}</span>
                                </td>
                              );
                            case 'paidWhen':
                              return (
                                <td
                                  key={def.id}
                                  className={`${bc} text-gray-700 text-[9px] font-mono whitespace-nowrap`}
                                  title={row.paid_at || ''}
                                >
                                  {formatEnrollReportDateTime(row.paid_at)}
                                </td>
                              );
                            case 'amt':
                              return (
                                <td key={def.id} className={`${bc} text-right font-medium text-gray-900 tabular-nums text-[10px] sm:text-[11px]`}>
                                  {amt > 0 ? (
                                    <span title={sourceCurrency !== 'inr' ? `Stored: ${String(row.payment_currency || '').toUpperCase()}` : ''}>
                                      {sym}{Number(amt).toLocaleString()}
                                    </span>
                                  ) : (
                                    '0'
                                  )}
                                </td>
                              );
                            case 'inr':
                              return <td key={def.id} className={`${bc} text-right tabular-nums text-gray-800`}>₹{amountInr.toLocaleString('en-IN')}</td>;
                            case 'runInr':
                              return <td key={def.id} className={`${bc} text-right font-semibold text-violet-900 tabular-nums`}>₹{cumulativeInr.toLocaleString('en-IN')}</td>;
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}

      {viewMode === 'program_three_month' && (
        loadingParticipants ? (
          <div className="text-center py-12 text-gray-400 text-sm">Loading program data…</div>
        ) : programBatchTitles.length === 0 ? (
          <div className="text-center py-12 text-gray-400 text-sm">
            No participant rows loaded. Adjust filters or confirm enrollments exist.
          </div>
        ) : threeMonthMonthlyRows.length === 0 ? (
          <div className="text-center py-12 text-gray-400 text-sm max-w-lg mx-auto leading-relaxed">
            No 3-month tier rows for this program and filters. Requires <strong>item type program</strong>, checkout{' '}
            <strong>tier_index</strong> pointing at a catalog tier labeled like &quot;3 Months&quot;, and that tier must have{' '}
            <strong>start_date</strong> / <strong>end_date</strong> in the program catalog.
          </div>
        ) : (
          <div className={ENROLL_TABLE_CARD_CLASS} data-testid="enrollments-program-3mo-monthly-table">
            <p className="text-[10px] text-gray-600 px-3 py-2.5 bg-gray-50/80 border-b border-gray-100 leading-relaxed">
              Sorted by <strong>eligibility month</strong> (YYYY-MM), then participant name. One row per person per month overlapping the chosen tier window.
            </p>
            <div className={ENROLL_TABLE_INNER_CLASS}>
              <table className="w-full table-fixed border-collapse text-[10px] sm:text-[11px]">
                <colgroup>
                  {visProgramThreeMoCols.map((d) => (
                    <col key={d.id} style={{ width: `${(d.weight / programThreeMoWeightSum) * 100}%` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10 border-b border-gray-200 bg-gray-100">
                  <tr>
                    {visProgramThreeMoCols.map((d) => (
                      <th key={d.id} className={cn('px-1 sm:px-2 py-2 font-semibold text-gray-700', d.headClass)}>
                        {d.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {threeMonthMonthlyRows.map((row, idx) => {
                    const serial = idx + 1;
                    const bc = 'px-1 sm:px-2 py-1.5 align-top min-w-0';
                    const isPayLink = isPaymentLinkEnrollment(row);
                    const originBadge = participantOriginBadge(row);
                    return (
                      <tr
                        key={row._explodeKey || `${row.enrollment_id}-${row.participant_index}-${row.eligibility_month}`}
                        className={`transition-colors ${
                          isPayLink
                            ? 'bg-emerald-50/80 border-l-4 border-emerald-500 hover:bg-emerald-100/60'
                            : 'odd:bg-white even:bg-violet-50/25 hover:bg-amber-50/35'
                        }`}
                      >
                        {visProgramThreeMoCols.map((def) => {
                          switch (def.id) {
                            case 'serial':
                              return <td key={def.id} className={`${bc} text-gray-500 tabular-nums`}>{serial}</td>;
                            case 'eligMonth':
                              return (
                                <td key={def.id} className={`${bc} font-mono text-gray-900`} title={row.eligibility_month || ''}>
                                  {row.eligibility_month || '—'}
                                </td>
                              );
                            case 'eligMonthLabel':
                              return (
                                <td key={def.id} className={`${bc} text-gray-800`} title={row.eligibility_month_label || ''}>
                                  {row.eligibility_month_label || '—'}
                                </td>
                              );
                            case 'cohort': {
                              const cohortTip3 = [row.portal_cohort && `Cohort: ${row.portal_cohort}`, row.chosen_start_date && `ISO: ${row.chosen_start_date}`]
                                .filter(Boolean)
                                .join(' · ');
                              return (
                                <td key={def.id} className={`${bc} text-teal-900 font-mono text-[9px]`} title={cohortTip3 || ''}>
                                  {formatProgramYmd(row.chosen_start_date)}
                                </td>
                              );
                            }
                            case 'tier': {
                              const tip3 = [
                                row.catalog_program_title,
                                row.tier_label,
                                formatProgramYmd(row.chosen_start_date),
                                formatProgramYmd(row.chosen_end_date),
                              ]
                                .filter((x) => x && x !== '—')
                                .join(' · ');
                              return (
                                <td key={def.id} className={`${bc} text-gray-800 leading-tight`} title={tip3}>
                                  {row.tier_label || row.catalog_program_title || '—'}
                                </td>
                              );
                            }
                            case 'progStart':
                              return (
                                <td
                                  key={def.id}
                                  className={`${bc} text-gray-700 text-[9px] font-mono`}
                                  title={[tierDatesSourceTip(row), row.catalog_program_title, row.chosen_start_date].filter(Boolean).join(' · ')}
                                >
                                  {formatProgramYmd(row.chosen_start_date)}
                                </td>
                              );
                            case 'progEnd':
                              return (
                                <td
                                  key={def.id}
                                  className={`${bc} text-gray-700 text-[9px] font-mono`}
                                  title={[row.catalog_program_title, row.chosen_end_date].filter(Boolean).join(' · ')}
                                >
                                  {formatProgramYmd(row.chosen_end_date)}
                                </td>
                              );
                            case 'name':
                              return <td key={def.id} className={`${bc} font-medium text-gray-900`} title={row.participant_name || ''}>{row.participant_name || '—'}</td>;
                            case 'city':
                              return <td key={def.id} className={`${bc} text-gray-700`} title={row.city}>{row.city || '—'}</td>;
                            case 'country':
                              return <td key={def.id} className={`${bc} text-gray-700`} title={row.country}>{row.country || '—'}</td>;
                            case 'mode':
                              return (
                                <td key={def.id} className={`${bc} text-gray-700 text-[9px] sm:text-[10px]`} title={participantAttendanceLabel(row.attendance_mode)}>
                                  {participantAttendanceLabel(row.attendance_mode)}
                                </td>
                              );
                            case 'origin':
                              return (
                                <td key={def.id} className={bc}>
                                  <span className={`inline-block text-[9px] px-1 py-0.5 rounded-md font-medium ${originBadge.className}`}>
                                    {originBadge.label}
                                  </span>
                                </td>
                              );
                            case 'invoice':
                              return (
                                <td key={def.id} className={`${bc} font-mono text-purple-800 break-all`} title={row.invoice_number || ''}>
                                  {row.invoice_number || '—'}
                                </td>
                              );
                            case 'enrollId':
                              return (
                                <td key={def.id} className={`${bc} font-mono text-gray-600 break-all text-[9px]`} title={row.enrollment_id || ''}>
                                  {row.enrollment_id || '—'}
                                </td>
                              );
                            default:
                              return null;
                          }
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )
      )}
    </div>
  );
};

export default EnrollmentsTab;
