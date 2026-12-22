import React, { useEffect, useState } from 'react';
import { Bell, BellOff, Building2, History, Moon, Shield, Smartphone, Sun } from 'lucide-react';
import {
  CountrySubdivisionFields,
  LocationFieldsValue,
} from '../components/location/CountrySubdivisionFields';
import { Avatar } from '../components/ui/Avatar';
import { PageHeader } from '../components/ui/PageHeader';
import { PWAInstallButton } from '../components/ui/PWAInstallButton';
import { usePushNotifications } from '../hooks/usePushNotifications';
import { useShepherdDesk } from '../state/ShepherdDeskContext';
import { PERMANENT_HIERARCHY_TIERS } from '../types/domain';
import { getCountryByName, getSubdivisionLabel } from '../utils/locations';

export const SettingsPage: React.FC = () => {
  const {
    activeChurch,
    updateChurchProfile,
    updateChurchSettings,
    theme,
    toggleTheme,
    effectivePermanentPosition,
    actorUid,
    currentDemoLeader,
    isGuestUser,
    capabilities,
    auditLogs,
    hasMoreAuditLogs,
    isLoadingMoreAuditLogs,
    loadMoreAuditLogs,
    pushToast,
  } = useShepherdDesk();

  const {
    isSupported: pushSupported,
    isFcmConfigured,
    configurationError,
    pushError,
    permission: pushPermission,
    isActive: pushActive,
    isUpdating: pushUpdating,
    enablePush,
    disablePush,
    sendTestNotification,
  } = usePushNotifications(actorUid);

  const resolvedCountry = activeChurch.countryCode
    ? activeChurch.countryCode
    : getCountryByName(activeChurch.country)?.isoCode || '';

  const [churchName, setChurchName] = useState(activeChurch.name);
  const [location, setLocation] = useState<LocationFieldsValue>({
    countryCode: resolvedCountry,
    countryName: activeChurch.country,
    subdivisionLabel:
      activeChurch.subdivisionLabel ||
      (resolvedCountry ? getSubdivisionLabel(resolvedCountry) : 'Administrative Region'),
    subdivisionCode: activeChurch.subdivisionCode || '',
    subdivisionName: activeChurch.subdivisionName || '',
    city: activeChurch.city,
    addressLine: activeChurch.addressLine || '',
  });
  const [primaryVenue, setPrimaryVenue] = useState(activeChurch.primaryVenue);
  const [motto, setMotto] = useState(activeChurch.motto);
  const [newServiceCat, setNewServiceCat] = useState('');
  const [newGroupCat, setNewGroupCat] = useState('');

  useEffect(() => {
    const code = activeChurch.countryCode || getCountryByName(activeChurch.country)?.isoCode || '';
    setChurchName(activeChurch.name);
    setLocation({
      countryCode: code,
      countryName: activeChurch.country,
      subdivisionLabel:
        activeChurch.subdivisionLabel || (code ? getSubdivisionLabel(code) : 'Administrative Region'),
      subdivisionCode: activeChurch.subdivisionCode || '',
      subdivisionName: activeChurch.subdivisionName || '',
      city: activeChurch.city,
      addressLine: activeChurch.addressLine || '',
    });
    setPrimaryVenue(activeChurch.primaryVenue);
    setMotto(activeChurch.motto);
    setNewServiceCat('');
    setNewGroupCat('');
  }, [
    activeChurch.id,
    activeChurch.name,
    activeChurch.city,
    activeChurch.country,
    activeChurch.countryCode,
    activeChurch.subdivisionLabel,
    activeChurch.subdivisionCode,
    activeChurch.subdivisionName,
    activeChurch.addressLine,
    activeChurch.primaryVenue,
    activeChurch.motto,
  ]);

  const inputCls =
    'w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-3 py-2 text-sm text-[#111318] dark:text-[#FFFFFF] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#075B78] disabled:opacity-65 disabled:cursor-not-allowed';

  const handleEnableDeviceAlerts = async () => {
    const res = await enablePush();
    if (res.ok) {
      pushToast(
        'Device notifications enabled',
        'ShepherdDesk will alert you on this device based on your selected categories.',
        'success'
      );
    } else if (res.error) {
      pushToast('Push notification setup', res.error, 'warning');
    }
  };

  const handleTestNotification = async () => {
    const res = await sendTestNotification();
    if (res.ok) {
      pushToast('Test notification sent', 'Check your device notification tray.', 'info');
    } else if (res.error) {
      pushToast('Unable to display test notification', res.error, 'warning');
    }
  };

  const effectivePushError = pushError || (!isFcmConfigured ? configurationError : null);

  const renderDeviceAlertsBox = () => (
    <div className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-[#F5F6F7] dark:bg-[#111318] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {pushActive ? (
            <Bell className="w-4 h-4 text-[#218653]" />
          ) : (
            <BellOff className="w-4 h-4 text-[#68727D]" />
          )}
          <span className="text-xs font-semibold text-[#111318] dark:text-[#FFFFFF]">
            Device Push Notifications
          </span>
        </div>
        <span
          className={`text-[11px] font-semibold ${
            !pushSupported
              ? 'text-[#68727D]'
              : !isFcmConfigured
                ? 'text-[#C74343]'
                : pushActive
                  ? 'text-[#218653]'
                  : pushPermission === 'denied'
                    ? 'text-[#C74343]'
                    : 'text-[#D99521]'
          }`}
        >
          {!pushSupported
            ? 'Unavailable in this browser'
            : !isFcmConfigured
              ? 'Configuration required'
              : pushActive
                ? 'Active on this device'
                : pushPermission === 'denied'
                  ? 'Blocked in browser settings'
                  : 'Not enabled yet'}
        </span>
      </div>

      <p className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
        Receive real-time alerts for new leadership appointments, assigned duties, deadlines, and urgent notices even while switching tabs or using the installed app.
      </p>

      {effectivePushError && (
        <div
          role="alert"
          className="rounded-lg border border-[#C74343]/30 bg-[#C74343]/10 px-3 py-2 text-[11px] font-medium text-[#B91C1C] dark:text-[#FCA5A5]"
        >
          {effectivePushError}
        </div>
      )}

      {pushSupported && (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          {pushActive ? (
            <>
              <button
                type="button"
                onClick={handleTestNotification}
                className="rounded-lg bg-[#075B78] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
              >
                Send Test Alert
              </button>
              <button
                type="button"
                onClick={() => {
                  disablePush();
                  pushToast(
                    'Device notifications paused',
                    'Alerts remain visible inside the Notification Centre.',
                    'info'
                  );
                }}
                className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#181C23] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-white/10"
              >
                Pause Device Alerts
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={pushUpdating || pushPermission === 'denied'}
              onClick={handleEnableDeviceAlerts}
              className="rounded-lg bg-[#075B78] disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
            >
              {pushUpdating ? 'Checking configuration...' : 'Enable Device Notifications'}
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (isGuestUser) {
    return (
      <div className="space-y-6">
        <PageHeader
          contextLabel={`${activeChurch.name} · Visiting Guest Workspace`}
          title="Guest Display & Workspace Preferences"
          description="Your access is scoped strictly to your assigned service engagements. Church governance and settings are restricted."
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {currentDemoLeader && (
            <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Visiting Minister Profile
              </h2>
              <div className="flex items-center gap-3">
                <Avatar
                  name={currentDemoLeader.fullName}
                  src={currentDemoLeader.avatarUrl}
                  size="lg"
                />
                <div>
                  <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                    {currentDemoLeader.fullName}
                  </p>
                  <p className="text-xs text-[#075B78] dark:text-[#4BA7C5] font-semibold">
                    Guest Leader (Temporary Engagement)
                  </p>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    {currentDemoLeader.email}
                  </p>
                </div>
              </div>
            </section>
          )}

          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
              Display Appearance
            </h2>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Theme Preference</p>
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  Switch between Light Mode and Dark Mode
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3.5 py-2 text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 shrink-0"
              >
                {theme === 'light' ? (
                  <>
                    <Moon className="w-4 h-4 text-[#075B78]" />
                    Dark Mode
                  </>
                ) : (
                  <>
                    <Sun className="w-4 h-4 text-[#4BA7C5]" />
                    Light Mode
                  </>
                )}
              </button>
            </div>
            <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C]">
              <PWAInstallButton variant="panel" />
            </div>
          </section>

          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3 lg:col-span-2">
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
              Notification Preferences
            </h2>
            {renderDeviceAlertsBox()}
          </section>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <PageHeader
        contextLabel={`${activeChurch.name} · Workspace Configuration`}
        title="Workspace & Identity Settings"
        description="Configure church identity, organizational leadership positions, service & group categories, notifications, calendar, and display theme."
      />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left Column */}
        <div className="lg:col-span-7 space-y-6">
          {/* Church Profile & Identity */}
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                  Church Profile & Identity
                </h2>
              </div>
              {!capabilities.canEditChurchSettings && (
                <span className="text-[11px] font-medium text-[#68727D] dark:text-[#9BA3AE]">
                  Overseer Managed
                </span>
              )}
            </div>

            <form
              className="space-y-3.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (!capabilities.canEditChurchSettings) {
                  pushToast(
                    'Church Overseer required',
                    'Only the Church Overseer can modify workspace profile settings.',
                    'warning'
                  );
                  return;
                }
                const cleanName = churchName.trim();
                const cleanCountry = location.countryName.trim();
                const cleanCity = location.city.trim();
                const cleanAddress = (location.addressLine || '').trim();
                if (!cleanName || cleanName.length < 2 || cleanName.length > 120) {
                  pushToast(
                    'Church name required',
                    'Enter a valid church or workspace name (2–120 characters).',
                    'warning'
                  );
                  return;
                }
                if (!location.countryCode || !cleanCountry || !cleanCity || cleanAddress.length < 3) {
                  pushToast(
                    'Complete location required',
                    'Select a country and provide city and physical street address (at least 3 characters).',
                    'warning'
                  );
                  return;
                }
                updateChurchProfile({
                  name: cleanName,
                  shortName: cleanName.slice(0, 20),
                  city: cleanCity,
                  country: cleanCountry,
                  countryCode: location.countryCode,
                  subdivisionLabel: location.subdivisionLabel,
                  subdivisionCode: location.subdivisionCode,
                  subdivisionName: location.subdivisionName,
                  addressLine: cleanAddress,
                  primaryVenue: primaryVenue.trim(),
                  motto: motto.trim(),
                });
              }}
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Church Name</label>
                <input
                  disabled={!capabilities.canEditChurchSettings}
                  className={inputCls}
                  value={churchName}
                  onChange={(e) => setChurchName(e.target.value)}
                  placeholder="Enter church or workspace name"
                />
              </div>

              <CountrySubdivisionFields
                value={location}
                onChange={setLocation}
                disabled={!capabilities.canEditChurchSettings}
                required={false}
                addressLabel="Physical Church Address"
                addressPlaceholder="Church street address"
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Primary Sanctuary / Venue</label>
                  <input
                    disabled={!capabilities.canEditChurchSettings}
                    className={inputCls}
                    value={primaryVenue}
                    onChange={(e) => setPrimaryVenue(e.target.value)}
                    placeholder="Primary venue name"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Ministry Motto</label>
                  <input
                    disabled={!capabilities.canEditChurchSettings}
                    className={inputCls}
                    value={motto}
                    onChange={(e) => setMotto(e.target.value)}
                    placeholder="Church motto or operational vision"
                  />
                </div>
              </div>
              {capabilities.canEditChurchSettings && (
                <div className="pt-1">
                  <button
                    type="submit"
                    className="rounded-lg bg-[#075B78] px-4 py-2 text-xs font-semibold text-white hover:bg-[#043B50]"
                  >
                    Save Church Profile
                  </button>
                </div>
              )}
            </form>
          </section>

          {/* Organizational Structure & Leadership Positions */}
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                  Six-Tier Permanent Leadership Hierarchy
                </h2>
              </div>
              <span className="text-[11px] font-semibold text-[#075B78] dark:text-[#E5C158]">
                Tier 1 Overseer Apex
              </span>
            </div>

            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
              The Church Overseer is the highest operational authority in {activeChurch.shortName}. No permanent or custom role can be placed above the Church Overseer.
            </p>

            <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] text-xs">
              {PERMANENT_HIERARCHY_TIERS.map((tier) => (
                <div key={tier.level} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono text-[#075B78] dark:text-[#4BA7C5] font-semibold mr-2">
                      T{tier.level}
                    </span>
                    <span className="font-semibold text-[#111318] dark:text-[#FFFFFF]">
                      {tier.pluralTitle}
                    </span>
                    <p className="mt-0.5 text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                      {tier.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            <p className="pt-2 border-t border-[#E2E5E8] dark:border-[#2A303C] text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
              The six permanent tiers are standardized across every ShepherdDesk workspace and enforced server-side. Time-bound operational roles (Monthly, Weekly, and Guest Service Leaders) are appointed in Monthly Planning and Leadership without modifying permanent tiers.
            </p>
          </section>

          {/* Service & Group Categories */}
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
              Service & Group Categories
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs">
              <div className="space-y-2.5">
                <p className="font-semibold">Service Categories</p>
                <ul className="space-y-1 text-[#68727D] dark:text-[#9BA3AE]">
                  {activeChurch.settings.serviceCategories.map((c) => (
                    <li key={c}>· {c}</li>
                  ))}
                </ul>
                {capabilities.canEditChurchSettings && (
                  <form
                    className="flex gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newServiceCat.trim()) return;
                      updateChurchSettings({
                        serviceCategories: [
                          ...activeChurch.settings.serviceCategories,
                          newServiceCat.trim(),
                        ],
                      });
                      setNewServiceCat('');
                    }}
                  >
                    <input
                      value={newServiceCat}
                      onChange={(e) => setNewServiceCat(e.target.value)}
                      placeholder="Add category..."
                      className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#075B78] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                    >
                      Add
                    </button>
                  </form>
                )}
              </div>

              <div className="space-y-2.5">
                <p className="font-semibold">Group Categories</p>
                <ul className="space-y-1 text-[#68727D] dark:text-[#9BA3AE]">
                  {activeChurch.settings.groupCategories.map((c) => (
                    <li key={c}>· {c}</li>
                  ))}
                </ul>
                {capabilities.canEditChurchSettings && (
                  <form
                    className="flex gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newGroupCat.trim()) return;
                      updateChurchSettings({
                        groupCategories: [
                          ...activeChurch.settings.groupCategories,
                          newGroupCat.trim(),
                        ],
                      });
                      setNewGroupCat('');
                    }}
                  >
                    <input
                      value={newGroupCat}
                      onChange={(e) => setNewGroupCat(e.target.value)}
                      placeholder="Add category..."
                      className="flex-1 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#075B78] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#043B50]"
                    >
                      Add
                    </button>
                  </form>
                )}
              </div>
            </div>
          </section>
        </div>

        {/* Right Column */}
        <div className="lg:col-span-5 space-y-6">
          {/* Active Role Context */}
          {currentDemoLeader && (
            <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Active Leader Profile
              </h2>
              <div className="flex items-center gap-3">
                <Avatar
                  name={currentDemoLeader.fullName}
                  src={currentDemoLeader.avatarUrl}
                  size="lg"
                />
                <div>
                  <p className="font-heading text-sm font-bold text-[#111318] dark:text-[#FFFFFF]">
                    {currentDemoLeader.fullName}
                  </p>
                  <p className="text-xs text-[#075B78] dark:text-[#4BA7C5] font-semibold">
                    Position: {effectivePermanentPosition}
                  </p>
                  <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                    {currentDemoLeader.email}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Theme & Interface Preferences */}
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-4">
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
              Theme & Interface Preferences
            </h2>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Display Appearance</p>
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  Switch between Light Mode and Dark Mode
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-2 rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3.5 py-2 text-xs font-semibold hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 shrink-0"
              >
                {theme === 'light' ? (
                  <>
                    <Moon className="w-4 h-4 text-[#075B78]" />
                    Dark Mode
                  </>
                ) : (
                  <>
                    <Sun className="w-4 h-4 text-[#4BA7C5]" />
                    Light Mode
                  </>
                )}
              </button>
            </div>

            <div className="pt-3 border-t border-[#E2E5E8] dark:border-[#2A303C] space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <span>Week Starts On</span>
                <select
                  disabled={!capabilities.canEditChurchSettings}
                  value={activeChurch.settings.weekStartsOn}
                  onChange={(e) =>
                    updateChurchSettings({
                      weekStartsOn: e.target.value as 'Sunday' | 'Monday',
                    })
                  }
                  className="rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] bg-white dark:bg-[#111318] px-2.5 py-1.5 font-semibold disabled:opacity-60"
                >
                  <option value="Sunday">Sunday</option>
                  <option value="Monday">Monday</option>
                </select>
              </div>
              <label className="flex items-center justify-between gap-3">
                <span>Require Task Acknowledgement</span>
                <input
                  type="checkbox"
                  disabled={!capabilities.canEditChurchSettings}
                  checked={activeChurch.settings.requireTaskAcknowledgement}
                  onChange={(e) =>
                    updateChurchSettings({ requireTaskAcknowledgement: e.target.checked })
                  }
                  className="rounded border-[#E2E5E8] text-[#075B78] focus:ring-[#075B78] disabled:opacity-60"
                />
              </label>
              <label className="flex items-center justify-between gap-3">
                <span>Monthly Leader Guest Appointments</span>
                <input
                  type="checkbox"
                  disabled={!capabilities.canEditChurchSettings}
                  checked={activeChurch.settings.allowMonthlyLeaderGuestAppointment}
                  onChange={(e) =>
                    updateChurchSettings({
                      allowMonthlyLeaderGuestAppointment: e.target.checked,
                    })
                  }
                  className="rounded border-[#E2E5E8] text-[#075B78] focus:ring-[#075B78] disabled:opacity-60"
                />
              </label>
            </div>
          </section>

          {/* Notification Preferences */}
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
            <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
              Notification Preferences
            </h2>
            {renderDeviceAlertsBox()}
            <div className="pt-1">
              {(
                [
                  ['appointments', 'New Leadership Appointments'],
                  ['taskAssignments', 'Task Assignments & Delegations'],
                  ['taskAcknowledgements', 'Acknowledgement Receipts'],
                  ['deadlines', 'Upcoming & Overdue Deadlines'],
                  ['announcements', 'Internal Leadership Announcements'],
                  ['scheduleChanges', 'Service & Calendar Schedule Updates'],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="flex items-center justify-between gap-3 text-xs py-1.5">
                  <span>{label}</span>
                  <input
                    type="checkbox"
                    checked={activeChurch.settings.notificationPreferences[key]}
                    onChange={(e) =>
                      updateChurchSettings({
                        notificationPreferences: {
                          ...activeChurch.settings.notificationPreferences,
                          [key]: e.target.checked,
                        },
                      })
                    }
                    className="rounded border-[#E2E5E8] text-[#075B78] focus:ring-[#075B78]"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* PWA Application Status */}
          <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
              <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                Install Desktop & Mobile App
              </h2>
            </div>
            <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
              Install ShepherdDesk on your phone, tablet, or desktop computer for quick access from your home screen or app launcher.
            </p>
            <PWAInstallButton variant="panel" />
          </section>

          {/* Overseer-Only Read-Only Audit Trail */}
          {capabilities.canRevokeDelegations && (
            <section className="rounded-xl bg-white dark:bg-[#181C23] border border-[#E2E5E8] dark:border-[#2A303C] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#075B78] dark:text-[#4BA7C5]" />
                  <h2 className="font-heading text-base font-bold text-[#111318] dark:text-[#FFFFFF]">
                    Workspace Audit Trail
                  </h2>
                </div>
                <span className="text-[11px] text-[#68727D] dark:text-[#9BA3AE]">
                  Read-only
                </span>
              </div>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-[#68727D] dark:text-[#9BA3AE]">
                  No operational audit events recorded yet for this workspace.
                </p>
              ) : (
                <>
                  <div className="divide-y divide-[#E2E5E8] dark:divide-[#2A303C] max-h-80 overflow-y-auto">
                    {auditLogs.map((entry) => (
                      <div key={entry.id} className="py-2.5 text-xs space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[#111318] dark:text-[#FFFFFF]">
                            {entry.action}
                          </span>
                          <span className="text-[11px] text-[#68727D] dark:text-[#9BA3AE] tabular-nums">
                            {String(entry.createdAt || '').slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                        <p className="text-[#68727D] dark:text-[#9BA3AE]">{entry.summary}</p>
                      </div>
                    ))}
                  </div>
                  {hasMoreAuditLogs && (
                    <button
                      type="button"
                      disabled={isLoadingMoreAuditLogs}
                      onClick={() => void loadMoreAuditLogs()}
                      className="w-full rounded-lg border border-[#E2E5E8] dark:border-[#2A303C] px-3 py-2 text-xs font-semibold text-[#075B78] dark:text-[#4BA7C5] hover:bg-[#EAF3F6] dark:hover:bg-[#075B78]/20 disabled:opacity-60"
                    >
                      {isLoadingMoreAuditLogs ? 'Loading older entries...' : 'Load More Audit Entries'}
                    </button>
                  )}
                </>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
