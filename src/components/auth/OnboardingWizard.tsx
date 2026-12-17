import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  Loader2,
  LogOut,
  RefreshCw,
  ShieldCheck,
  Upload,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../../state/AuthContext';
import {
  getAllDialCodes,
  getAllTimezones,
  getSuggestedTimezoneForCountry,
} from '../../utils/locations';
import {
  combineInternationalPhone,
  joinChurchRequestSchema,
} from '../../utils/validation';
import {
  churchInfoSchema,
  personalInfoSchema,
} from '../../utils/onboardingValidation';
import { ShepherdDeskLogo } from '../brand/ShepherdDeskLogo';
import { CountrySubdivisionFields } from '../location/CountrySubdivisionFields';
import { SearchableSelect } from '../location/SearchableSelect';

type WizardStep = 2 | 3 | 4 | 5;

interface OnboardingDraftState {
  step: WizardStep;
  idempotencyKey: string;
  termsAccepted: boolean;
  personal: {
    firstName: string;
    lastName: string;
    email: string;
    phoneDialCode: string;
    phoneNumber: string;
    countryCode: string;
    countryName: string;
    subdivisionLabel: string;
    subdivisionCode: string;
    subdivisionName: string;
    city: string;
    addressLine: string;
    avatarUrl: string;
    preferredLanguage: string;
    timezone: string;
  };
  church: {
    churchName: string;
    countryCode: string;
    countryName: string;
    subdivisionLabel: string;
    subdivisionCode: string;
    subdivisionName: string;
    city: string;
    addressLine: string;
    contactDialCode: string;
    contactPhone: string;
    contactEmail: string;
    website: string;
    logoUrl: string;
    denominationOrNetwork: string;
    locationNotes: string;
  };
}

function makeIdempotencyKey(uid: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `onb-${uid.slice(0, 8)}-${Date.now().toString(36)}-${rand}`;
}

function splitDisplayName(displayName: string | null | undefined): { firstName: string; lastName: string } {
  const cleaned = (displayName || '').trim();
  if (!cleaned) return { firstName: '', lastName: '' };
  const parts = cleaned.split(/\s+/);
  return {
    firstName: parts[0] || '',
    lastName: parts.slice(1).join(' ') || '',
  };
}

async function compressImageFileToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP image.');
  }
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to read image file.'));
      el.src = bitmapUrl;
    });
    const maxDim = 256;
    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas unavailable for image processing.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
    if (dataUrl.length > 95_000) {
      throw new Error('Image is still too large after compression. Choose a smaller image or paste an HTTPS URL.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export const OnboardingWizard: React.FC = () => {
  const {
    firebaseUser,
    profile,
    sessionError,
    isBusy,
    completeOnboarding,
    submitJoinRequest,
    refreshSession,
    signOut,
    clearSessionError,
  } = useAuth();

  const uid = firebaseUser?.uid || '';
  const storageKey = `shepherddesk-onboarding-draft-${uid}`;

  const initialDraft = useMemo((): OnboardingDraftState => {
    const defaultTimezone = (() => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
      } catch {
        return 'UTC';
      }
    })();

    let signupNames = { firstName: '', lastName: '' };
    if (uid) {
      try {
        const rawNames = sessionStorage.getItem(`shepherddesk-signup-name-${uid}`);
        if (rawNames) {
          signupNames = JSON.parse(rawNames) as { firstName: string; lastName: string };
        }
      } catch {
        // ignore
      }
    }

    const googleNames = splitDisplayName(firebaseUser?.displayName);

    const baseDraft: OnboardingDraftState = {
      step: 2,
      idempotencyKey: makeIdempotencyKey(uid || 'user'),
      termsAccepted: false,
      personal: {
        firstName: profile?.firstName || signupNames.firstName || googleNames.firstName || '',
        lastName: profile?.lastName || signupNames.lastName || googleNames.lastName || '',
        email: profile?.email || firebaseUser?.email || '',
        phoneDialCode: profile?.phoneDialCode || '+254',
        phoneNumber: profile?.phoneNumber || '',
        countryCode: profile?.countryCode || '',
        countryName: profile?.countryName || '',
        subdivisionLabel: profile?.subdivisionLabel || 'Administrative Region',
        subdivisionCode: profile?.subdivisionCode || '',
        subdivisionName: profile?.subdivisionName || '',
        city: profile?.city || '',
        addressLine: profile?.addressLine || '',
        avatarUrl: profile?.avatarUrl || firebaseUser?.photoURL || '',
        preferredLanguage: profile?.preferredLanguage || 'English',
        timezone: profile?.timezone || defaultTimezone,
      },
      church: {
        churchName: '',
        countryCode: '',
        countryName: '',
        subdivisionLabel: 'Administrative Region',
        subdivisionCode: '',
        subdivisionName: '',
        city: '',
        addressLine: '',
        contactDialCode: '+254',
        contactPhone: '',
        contactEmail: '',
        website: '',
        logoUrl: '',
        denominationOrNetwork: '',
        locationNotes: '',
      },
    };

    if (!uid) return baseDraft;
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<OnboardingDraftState>;
        return {
          ...baseDraft,
          ...parsed,
          idempotencyKey: parsed.idempotencyKey || baseDraft.idempotencyKey,
          personal: {
            ...baseDraft.personal,
            ...(parsed.personal || {}),
            email: firebaseUser?.email || parsed.personal?.email || baseDraft.personal.email,
          },
          church: {
            ...baseDraft.church,
            ...(parsed.church || {}),
          },
        };
      }
    } catch {
      // ignore corrupted storage
    }
    return baseDraft;
  }, [uid, storageKey, firebaseUser, profile]);

  const [draft, setDraft] = useState<OnboardingDraftState>(initialDraft);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [joinExistingMode, setJoinExistingMode] = useState(false);
  const [joinChurchId, setJoinChurchId] = useState('');
  const [joinNote, setJoinNote] = useState('');
  const [joinSubmittedChurchId, setJoinSubmittedChurchId] = useState<string | null>(null);

  useEffect(() => {
    if (!uid) return;
    try {
      sessionStorage.setItem(storageKey, JSON.stringify(draft));
    } catch {
      // ignore storage quota errors
    }
  }, [draft, uid, storageKey]);

  const dialCodeOptions = useMemo(
    () =>
      getAllDialCodes().map((item) => ({
        value: item.dialCode,
        label: item.label,
        secondaryLabel: item.isoCode,
        searchText: `${item.countryName} ${item.dialCode} ${item.isoCode}`,
      })),
    []
  );

  const timezoneOptions = useMemo(
    () =>
      getAllTimezones().map((tz) => ({
        value: tz,
        label: tz.replace(/_/g, ' '),
        searchText: tz,
      })),
    []
  );

  const validatePersonalStep = (): boolean => {
    const parsed = personalInfoSchema.safeParse(draft.personal);
    if (parsed.success) {
      setFieldErrors({});
      return true;
    }
    const nextErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!nextErrors[key]) nextErrors[key] = issue.message;
    }
    setFieldErrors(nextErrors);
    return false;
  };

  const validateChurchStep = (): boolean => {
    const parsed = churchInfoSchema.safeParse(draft.church);
    if (parsed.success) {
      setFieldErrors({});
      return true;
    }
    const nextErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] || 'form');
      if (!nextErrors[key]) nextErrors[key] = issue.message;
    }
    setFieldErrors(nextErrors);
    return false;
  };

  const handleSubmitOnboarding = async () => {
    setSubmitError(null);
    clearSessionError();

    if (!draft.termsAccepted) {
      setFieldErrors({ termsAccepted: 'You must accept the Terms of Service and Privacy Policy.' });
      return;
    }

    setDraft((prev) => ({ ...prev, step: 5 }));
    try {
      await completeOnboarding({
        idempotencyKey: draft.idempotencyKey,
        termsAccepted: true,
        personal: draft.personal,
        church: draft.church,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Workspace initialization failed.';
      setSubmitError(msg);
    }
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setFieldErrors({});
    const fullName = `${draft.personal.firstName} ${draft.personal.lastName}`.trim() || firebaseUser?.displayName || '';
    const check = joinChurchRequestSchema.safeParse({
      churchId: joinChurchId,
      fullName,
      note: joinNote,
    });
    if (!check.success) {
      setSubmitError(check.error.issues[0]?.message || 'Enter a valid Church ID and full name.');
      return;
    }
    try {
      await submitJoinRequest(check.data);
      setJoinSubmittedChurchId(check.data.churchId);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to send join request.');
    }
  };

  const inputCls =
    'w-full min-h-[42px] rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78]';

  const stepsMeta = [
    { num: 1, title: 'Account' },
    { num: 2, title: 'Personal Profile' },
    { num: 3, title: 'Church Workspace' },
    { num: 4, title: 'Review' },
    { num: 5, title: 'Initialize' },
  ];

  return (
    <div className="min-h-screen bg-[#F5F6F7] dark:bg-[#111318] text-[#111318] dark:text-[#FFFFFF] flex flex-col">
      {/* Top Bar */}
      <header className="bg-white dark:bg-[#181C23] border-b border-[#E2E5E8] dark:border-[#2A303C] px-4 sm:px-8 h-16 flex items-center justify-between gap-4">
        <ShepherdDeskLogo variant="compact" />
        <div className="flex items-center gap-3">
          <span className="hidden sm:inline text-xs text-[#68727D] dark:text-[#9BA3AE] truncate max-w-[240px]">
            {firebaseUser?.email}
          </span>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void signOut()}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-white/5 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5 text-[#68727D]" />
            <span>Sign Out</span>
          </button>
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Session Recovery / Server Alert Banner */}
        {(sessionError || submitError) && (
          <div className="rounded-xl border border-[#D99521]/40 bg-[#D99521]/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 text-xs text-[#111318] dark:text-[#FFFFFF]">
              <AlertCircle className="w-4 h-4 text-[#D99521] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">Onboarding Recovery Notice</p>
                <p className="text-[#68727D] dark:text-[#CBD5E1]">{submitError || sessionError}</p>
              </div>
            </div>
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void refreshSession()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] text-xs font-semibold shrink-0 hover:bg-[#EAF3F6] disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-[#075B78] ${isBusy ? 'animate-spin' : ''}`} />
              <span>{isBusy ? 'Checking...' : 'Re-check Account'}</span>
            </button>
          </div>
        )}

        {/* Step Progress Indicator */}
        <nav aria-label="Onboarding Steps" className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-4">
          <ol className="grid grid-cols-5 gap-2">
            {stepsMeta.map((s) => {
              const completed = s.num < draft.step || (s.num === 1);
              const active = s.num === draft.step;
              return (
                <li key={s.num} className="flex flex-col sm:flex-row items-center gap-2 min-w-0">
                  <span
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold tabular-nums shrink-0 ${
                      active
                        ? 'bg-[#075B78] text-white'
                        : completed
                          ? 'bg-[#218653] text-white'
                          : 'bg-[#F5F6F7] dark:bg-[#111318] text-[#68727D] border border-[#E2E5E8] dark:border-[#2A303C]'
                    }`}
                  >
                    {completed && !active ? <Check className="w-3.5 h-3.5" /> : s.num}
                  </span>
                  <span
                    className={`text-[11px] sm:text-xs truncate ${
                      active
                        ? 'font-bold text-[#075B78] dark:text-[#4BA7C5]'
                        : 'font-medium text-[#68727D] dark:text-[#9BA3AE]'
                    }`}
                  >
                    {s.title}
                  </span>
                </li>
              );
            })}
          </ol>
        </nav>

        {/* Step 2 — Personal Information */}
        {draft.step === 2 && (
          <section className="rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 space-y-6">
            <div>
              <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                Step 2 of 5 · Leader Profile
              </p>
              <h1 className="font-heading text-xl font-bold mt-1">
                Complete your personal profile
              </h1>
              <p className="text-sm text-[#68727D] dark:text-[#9BA3AE] mt-1">
                Review your identity and enter your personal contact details and residential location.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  First Name <span className="text-[#C74343]">*</span>
                </label>
                <input
                  type="text"
                  value={draft.personal.firstName}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      personal: { ...prev.personal, firstName: e.target.value },
                    }))
                  }
                  placeholder="First name"
                  className={`${inputCls} ${fieldErrors.firstName ? 'border-[#C74343]' : ''}`}
                />
                {fieldErrors.firstName && (
                  <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.firstName}</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Last Name <span className="text-[#C74343]">*</span>
                </label>
                <input
                  type="text"
                  value={draft.personal.lastName}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      personal: { ...prev.personal, lastName: e.target.value },
                    }))
                  }
                  placeholder="Last name"
                  className={`${inputCls} ${fieldErrors.lastName ? 'border-[#C74343]' : ''}`}
                />
                {fieldErrors.lastName && (
                  <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.lastName}</p>
                )}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">
                Verified Email Address <span className="text-[#C74343]">*</span>
              </label>
              <input
                type="email"
                readOnly
                value={draft.personal.email}
                className={`${inputCls} bg-[#F5F6F7] dark:bg-[#111318]/70 text-[#68727D] cursor-not-allowed`}
              />
            </div>

            <div className="pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C] space-y-4">
              <h2 className="font-heading text-sm font-bold">Personal Location & Contact</h2>

              <CountrySubdivisionFields
                value={{
                  countryCode: draft.personal.countryCode,
                  countryName: draft.personal.countryName,
                  subdivisionLabel: draft.personal.subdivisionLabel,
                  subdivisionCode: draft.personal.subdivisionCode,
                  subdivisionName: draft.personal.subdivisionName,
                  city: draft.personal.city,
                  addressLine: draft.personal.addressLine,
                }}
                addressLabel="Personal Physical Address / Location"
                addressPlaceholder="Residential street address or area"
                errors={{
                  countryCode: fieldErrors.countryCode,
                  subdivisionName: fieldErrors.subdivisionName,
                  city: fieldErrors.city,
                  addressLine: fieldErrors.addressLine,
                }}
                onChange={(nextLoc, selectedCountry) => {
                  setDraft((prev) => ({
                    ...prev,
                    personal: {
                      ...prev.personal,
                      ...nextLoc,
                      addressLine: nextLoc.addressLine || '',
                      ...(selectedCountry
                        ? {
                            phoneDialCode: selectedCountry.dialCode,
                            timezone: getSuggestedTimezoneForCountry(selectedCountry.isoCode),
                          }
                        : {}),
                    },
                  }));
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                <div className="sm:col-span-5">
                  <SearchableSelect
                    label="Dialing Code"
                    required
                    value={draft.personal.phoneDialCode}
                    options={dialCodeOptions}
                    searchPlaceholder="Search country or code..."
                    error={fieldErrors.phoneDialCode}
                    onChange={(dialCode) =>
                      setDraft((prev) => ({
                        ...prev,
                        personal: { ...prev.personal, phoneDialCode: dialCode },
                      }))
                    }
                  />
                </div>
                <div className="sm:col-span-7">
                  <label className="block text-xs font-semibold mb-1.5">
                    Phone Number <span className="text-[#C74343]">*</span>
                  </label>
                  <input
                    type="tel"
                    value={draft.personal.phoneNumber}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        personal: { ...prev.personal, phoneNumber: e.target.value },
                      }))
                    }
                    placeholder="712 345 678"
                    className={`${inputCls} tabular-nums ${fieldErrors.phoneNumber ? 'border-[#C74343]' : ''}`}
                  />
                  {fieldErrors.phoneNumber && (
                    <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.phoneNumber}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C] space-y-4">
              <h2 className="font-heading text-sm font-bold">Preferences & Optional Profile Photo</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold mb-1.5">Preferred Language</label>
                  <select
                    value={draft.personal.preferredLanguage}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        personal: { ...prev.personal, preferredLanguage: e.target.value },
                      }))
                    }
                    className={inputCls}
                  >
                    <option value="English">English</option>
                    <option value="Swahili">Kiswahili</option>
                    <option value="French">Français</option>
                    <option value="Spanish">Español</option>
                    <option value="Portuguese">Português</option>
                    <option value="German">Deutsch</option>
                  </select>
                </div>

                <SearchableSelect
                  label="Time Zone"
                  required
                  value={draft.personal.timezone}
                  options={timezoneOptions}
                  searchPlaceholder="Search IANA time zone..."
                  error={fieldErrors.timezone}
                  onChange={(tz) =>
                    setDraft((prev) => ({
                      ...prev,
                      personal: { ...prev.personal, timezone: tz },
                    }))
                  }
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
                <div className="sm:col-span-8">
                  <label className="block text-xs font-semibold mb-1.5">
                    Profile Photograph URL (Optional)
                  </label>
                  <input
                    type="url"
                    value={draft.personal.avatarUrl}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        personal: { ...prev.personal, avatarUrl: e.target.value },
                      }))
                    }
                    placeholder="https://..."
                    className={`${inputCls} ${fieldErrors.avatarUrl ? 'border-[#C74343]' : ''}`}
                  />
                  {fieldErrors.avatarUrl && (
                    <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.avatarUrl}</p>
                  )}
                </div>
                <div className="sm:col-span-4">
                  <label className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-[#EAF3F6] dark:hover:bg-white/5">
                    <Upload className="w-3.5 h-3.5 text-[#075B78]" />
                    <span>Upload Photo</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="sr-only"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const dataUrl = await compressImageFileToDataUrl(file);
                          setDraft((prev) => ({
                            ...prev,
                            personal: { ...prev.personal, avatarUrl: dataUrl },
                          }));
                          setFieldErrors((prev) => ({ ...prev, avatarUrl: '' }));
                        } catch (err) {
                          setFieldErrors((prev) => ({
                            ...prev,
                            avatarUrl: err instanceof Error ? err.message : 'Image upload failed.',
                          }));
                        }
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  if (validatePersonalStep()) {
                    setDraft((prev) => ({ ...prev, step: 3 }));
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                }}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-5 py-2.5 text-sm font-semibold text-white transition-colors"
              >
                <span>Continue to Church Details</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </section>
        )}

        {/* Step 3 — Church Information (or Restricted Existing-Church Join Request) */}
        {draft.step === 3 && (
          <section className="rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                  Step 3 of 5 · Church Workspace
                </p>
                <h1 className="font-heading text-xl font-bold mt-1">
                  {joinExistingMode
                    ? 'Request membership in an existing church'
                    : 'Register your church workspace'}
                </h1>
                <p className="text-sm text-[#68727D] dark:text-[#9BA3AE] mt-1">
                  {joinExistingMode
                    ? 'Submit a restricted membership request for review by that church’s Overseer.'
                    : 'Church location and contact details are stored separately from your personal residence.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setJoinExistingMode((prev) => !prev);
                  setFieldErrors({});
                  setSubmitError(null);
                }}
                className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:underline shrink-0 text-left"
              >
                {joinExistingMode
                  ? 'Register a new church workspace instead'
                  : 'Joining an existing church instead?'}
              </button>
            </div>

            {joinExistingMode ? (
              <div className="space-y-4">
                {joinSubmittedChurchId ? (
                  <div className="rounded-xl border border-[#218653]/30 bg-[#218653]/10 p-5 space-y-3">
                    <div className="flex items-center gap-2 text-[#218653] font-semibold text-sm">
                      <CheckCircle2 className="w-5 h-5" />
                      <span>Membership Request Submitted</span>
                    </div>
                    <p className="text-xs text-[#111318] dark:text-[#CBD5E1] leading-relaxed">
                      Your pending request for workspace{' '}
                      <span className="font-mono font-semibold">{joinSubmittedChurchId}</span> has
                      been recorded. An authorized Church Overseer must approve your membership
                      before access is granted.
                    </p>
                    <button
                      type="button"
                      onClick={() => void refreshSession()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#075B78] px-4 py-2 text-xs font-semibold text-white"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Check Approval Status</span>
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleJoinSubmit} className="space-y-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Church Workspace ID <span className="text-[#C74343]">*</span>
                      </label>
                      <input
                        required
                        value={joinChurchId}
                        onChange={(e) => setJoinChurchId(e.target.value)}
                        placeholder="Enter Church ID shared by your Church Overseer"
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Note for Church Overseer (Optional)
                      </label>
                      <textarea
                        rows={3}
                        value={joinNote}
                        onChange={(e) => setJoinNote(e.target.value)}
                        placeholder="Mention your ministry unit or leader who invited you..."
                        className={inputCls}
                      />
                    </div>
                    <div className="flex items-center justify-between pt-2">
                      <button
                        type="button"
                        onClick={() => setDraft((prev) => ({ ...prev, step: 2 }))}
                        className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2 text-sm font-medium"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Back</span>
                      </button>
                      <button
                        type="submit"
                        disabled={isBusy}
                        className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
                      >
                        {isBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <UserCheck className="w-4 h-4" />}
                        <span>Submit Restricted Request</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-4">
                  <div>
                    <label className="block text-xs font-semibold mb-1.5">
                      Official Church Name <span className="text-[#C74343]">*</span>
                    </label>
                    <input
                      type="text"
                      value={draft.church.churchName}
                      onChange={(e) =>
                        setDraft((prev) => ({
                          ...prev,
                          church: { ...prev.church, churchName: e.target.value },
                        }))
                      }
                      placeholder="Saved as your official ShepherdDesk workspace name"
                      className={`${inputCls} ${fieldErrors.churchName ? 'border-[#C74343]' : ''}`}
                    />
                    {fieldErrors.churchName && (
                      <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.churchName}</p>
                    )}
                  </div>

                  <CountrySubdivisionFields
                    value={{
                      countryCode: draft.church.countryCode,
                      countryName: draft.church.countryName,
                      subdivisionLabel: draft.church.subdivisionLabel,
                      subdivisionCode: draft.church.subdivisionCode,
                      subdivisionName: draft.church.subdivisionName,
                      city: draft.church.city,
                      addressLine: draft.church.addressLine,
                    }}
                    addressLabel="Physical Church Address"
                    addressPlaceholder="Sanctuary street address or compound"
                    errors={{
                      countryCode: fieldErrors.countryCode,
                      subdivisionName: fieldErrors.subdivisionName,
                      city: fieldErrors.city,
                      addressLine: fieldErrors.addressLine,
                    }}
                    onChange={(nextLoc, selectedCountry) => {
                      setDraft((prev) => ({
                        ...prev,
                        church: {
                          ...prev.church,
                          ...nextLoc,
                          addressLine: nextLoc.addressLine || '',
                          ...(selectedCountry ? { contactDialCode: selectedCountry.dialCode } : {}),
                        },
                      }));
                    }}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
                    <div className="sm:col-span-5">
                      <SearchableSelect
                        label="Church Dialing Code"
                        required
                        value={draft.church.contactDialCode}
                        options={dialCodeOptions}
                        searchPlaceholder="Search dialing code..."
                        error={fieldErrors.contactDialCode}
                        onChange={(dialCode) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, contactDialCode: dialCode },
                          }))
                        }
                      />
                    </div>
                    <div className="sm:col-span-7">
                      <label className="block text-xs font-semibold mb-1.5">
                        Church Contact Phone <span className="text-[#C74343]">*</span>
                      </label>
                      <input
                        type="tel"
                        value={draft.church.contactPhone}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, contactPhone: e.target.value },
                          }))
                        }
                        placeholder="Church office telephone"
                        className={`${inputCls} tabular-nums ${fieldErrors.contactPhone ? 'border-[#C74343]' : ''}`}
                      />
                      {fieldErrors.contactPhone && (
                        <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.contactPhone}</p>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Church Email Address (Optional)
                      </label>
                      <input
                        type="email"
                        value={draft.church.contactEmail}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, contactEmail: e.target.value },
                          }))
                        }
                        placeholder="office@church.org"
                        className={`${inputCls} ${fieldErrors.contactEmail ? 'border-[#C74343]' : ''}`}
                      />
                      {fieldErrors.contactEmail && (
                        <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.contactEmail}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Denomination / Affiliation (Optional)
                      </label>
                      <input
                        type="text"
                        value={draft.church.denominationOrNetwork}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, denominationOrNetwork: e.target.value },
                          }))
                        }
                        placeholder="Network or fellowship affiliation"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Church Website (Optional)
                      </label>
                      <input
                        type="url"
                        value={draft.church.website}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, website: e.target.value },
                          }))
                        }
                        placeholder="https://..."
                        className={`${inputCls} ${fieldErrors.website ? 'border-[#C74343]' : ''}`}
                      />
                      {fieldErrors.website && (
                        <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.website}</p>
                      )}
                    </div>

                    <div>
                      <label className="block text-xs font-semibold mb-1.5">
                        Additional Location Description (Optional)
                      </label>
                      <input
                        type="text"
                        value={draft.church.locationNotes}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, locationNotes: e.target.value },
                          }))
                        }
                        placeholder="Campus landmarks or directions"
                        className={inputCls}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5 items-end">
                    <div className="sm:col-span-8">
                      <label className="block text-xs font-semibold mb-1.5">
                        Church Logo URL (Optional)
                      </label>
                      <input
                        type="url"
                        value={draft.church.logoUrl}
                        onChange={(e) =>
                          setDraft((prev) => ({
                            ...prev,
                            church: { ...prev.church, logoUrl: e.target.value },
                          }))
                        }
                        placeholder="https://..."
                        className={`${inputCls} ${fieldErrors.logoUrl ? 'border-[#C74343]' : ''}`}
                      />
                      {fieldErrors.logoUrl && (
                        <p className="mt-1 text-xs text-[#C74343]">{fieldErrors.logoUrl}</p>
                      )}
                    </div>
                    <div className="sm:col-span-4">
                      <label className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-xs font-semibold cursor-pointer hover:bg-[#EAF3F6] dark:hover:bg-white/5">
                        <Upload className="w-3.5 h-3.5 text-[#075B78]" />
                        <span>Upload Logo</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="sr-only"
                          onChange={async (e) => {
                            const file = e.target.files?.[0];
                            if (!file) return;
                            try {
                              const dataUrl = await compressImageFileToDataUrl(file);
                              setDraft((prev) => ({
                                ...prev,
                                church: { ...prev.church, logoUrl: dataUrl },
                              }));
                              setFieldErrors((prev) => ({ ...prev, logoUrl: '' }));
                            } catch (err) {
                              setFieldErrors((prev) => ({
                                ...prev,
                                logoUrl: err instanceof Error ? err.message : 'Logo upload failed.',
                              }));
                            }
                          }}
                        />
                      </label>
                    </div>
                  </div>
                </div>

                <div className="pt-4 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setFieldErrors({});
                      setDraft((prev) => ({ ...prev, step: 2 }));
                    }}
                    className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2 text-sm font-medium hover:bg-[#F5F6F7] dark:hover:bg-white/5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (validateChurchStep()) {
                        setDraft((prev) => ({ ...prev, step: 4 }));
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }}
                    className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-5 py-2.5 text-sm font-semibold text-white transition-colors"
                  >
                    <span>Review & Confirm</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </>
            )}
          </section>
        )}

        {/* Step 4 — Review & Confirm */}
        {draft.step === 4 && (
          <section className="rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-6 sm:p-8 space-y-6">
            <div>
              <p className="text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                Step 4 of 5 · Review & Terms
              </p>
              <h1 className="font-heading text-xl font-bold mt-1">
                Confirm your registration details
              </h1>
              <p className="text-sm text-[#68727D] dark:text-[#9BA3AE] mt-1">
                Verify your personal information and official church workspace details before
                initialization.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Personal Summary */}
              <div className="rounded-xl bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-heading text-sm font-bold">Personal Profile</h2>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, step: 2 }))}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#075B78] hover:underline"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Full Name</dt>
                    <dd className="font-semibold">
                      {draft.personal.firstName} {draft.personal.lastName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Email</dt>
                    <dd className="font-semibold">{draft.personal.email}</dd>
                  </div>
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Phone</dt>
                    <dd className="font-semibold tabular-nums">
                      {combineInternationalPhone(
                        draft.personal.phoneDialCode,
                        draft.personal.phoneNumber
                      )}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Personal Location</dt>
                    <dd className="font-semibold">
                      {draft.personal.addressLine}, {draft.personal.city},{' '}
                      {draft.personal.subdivisionName} ({draft.personal.subdivisionLabel}),{' '}
                      {draft.personal.countryName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Time Zone / Language</dt>
                    <dd className="font-semibold">
                      {draft.personal.timezone} · {draft.personal.preferredLanguage}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Church Summary */}
              <div className="rounded-xl bg-[#F5F6F7] dark:bg-[#111318] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-heading text-sm font-bold">Church Workspace</h2>
                  <button
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, step: 3 }))}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#075B78] hover:underline"
                  >
                    <Edit3 className="w-3.5 h-3.5" />
                    <span>Edit</span>
                  </button>
                </div>
                <dl className="space-y-2 text-xs">
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Official Workspace Name</dt>
                    <dd className="font-semibold">{draft.church.churchName}</dd>
                  </div>
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Church Contact Phone</dt>
                    <dd className="font-semibold tabular-nums">
                      {combineInternationalPhone(
                        draft.church.contactDialCode,
                        draft.church.contactPhone
                      )}
                    </dd>
                  </div>
                  {draft.church.contactEmail && (
                    <div>
                      <dt className="text-[#68727D] dark:text-[#9BA3AE]">Church Email</dt>
                      <dd className="font-semibold">{draft.church.contactEmail}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Church Location</dt>
                    <dd className="font-semibold">
                      {draft.church.addressLine}, {draft.church.city},{' '}
                      {draft.church.subdivisionName} ({draft.church.subdivisionLabel}),{' '}
                      {draft.church.countryName}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#68727D] dark:text-[#9BA3AE]">Initial Role</dt>
                    <dd className="font-semibold text-[#075B78] dark:text-[#4BA7C5]">
                      Church Overseer (assigned upon workspace setup)
                    </dd>
                  </div>
                </dl>
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E5E8] dark:border-[#2A303C] p-4 space-y-2">
              <label className="flex items-start gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={draft.termsAccepted}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, termsAccepted: e.target.checked }));
                    setFieldErrors((prev) => ({ ...prev, termsAccepted: '' }));
                  }}
                  className="mt-0.5 rounded border-[#E2E5E8] text-[#075B78] focus:ring-[#075B78]"
                />
                <span className="text-xs text-[#111318] dark:text-[#E2E8F0] leading-relaxed">
                  I confirm that the personal and church information provided is accurate, that I
                  am authorized to initialize this church workspace, and that I accept the
                  ShepherdDesk Terms of Service and Privacy Policy.
                </span>
              </label>
              {fieldErrors.termsAccepted && (
                <p className="text-xs text-[#C74343]">{fieldErrors.termsAccepted}</p>
              )}
            </div>

            <div className="pt-4 border-t border-[#E2E5E8] dark:border-[#2A303C] flex items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, step: 3 }))}
                className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2 text-sm font-medium hover:bg-[#F5F6F7] dark:hover:bg-white/5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleSubmitOnboarding()}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-5 py-2.5 text-sm font-semibold text-white transition-colors disabled:opacity-60"
              >
                {isBusy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ShieldCheck className="w-4 h-4" />
                )}
                <span>Initialize Church Workspace</span>
              </button>
            </div>
          </section>
        )}

        {/* Step 5 — Workspace Initialization & Error Recovery */}
        {draft.step === 5 && (
          <section className="rounded-2xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-8 text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-[#EAF3F6] dark:bg-[#075B78]/20 text-[#075B78] dark:text-[#4BA7C5] flex items-center justify-center mx-auto">
              {isBusy ? (
                <Loader2 className="w-6 h-6 animate-spin" />
              ) : submitError ? (
                <AlertCircle className="w-6 h-6 text-[#C74343]" />
              ) : (
                <Building2 className="w-6 h-6" />
              )}
            </div>

            <div className="max-w-md mx-auto space-y-2">
              <h1 className="font-heading text-xl font-bold">
                {isBusy
                  ? 'Setting up your church workspace...'
                  : submitError
                    ? 'Workspace setup paused'
                    : 'Ready to enter your Church Overseer workspace'}
              </h1>
              <p className="text-sm text-[#68727D] dark:text-[#9BA3AE]">
                {isBusy
                  ? 'Creating your profile and preparing your church workspace. Please wait a moment.'
                  : submitError
                    ? 'Your entered information is safely preserved. Review the message above and retry when ready.'
                    : 'Preparing your dashboard...'}
              </p>
            </div>

            {!isBusy && submitError && (
              <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setDraft((prev) => ({ ...prev, step: 4 }))}
                  className="min-h-[42px] inline-flex items-center gap-1.5 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-4 py-2 text-sm font-medium"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Review</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSubmitOnboarding()}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-lg bg-[#075B78] hover:bg-[#043B50] px-5 py-2 text-sm font-semibold text-white"
                >
                  <RefreshCw className="w-4 h-4" />
                  <span>Retry Workspace Initialization</span>
                </button>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
