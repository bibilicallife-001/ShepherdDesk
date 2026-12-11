import React, { useEffect, useState } from 'react';
import { Bell, BellOff, Building2, History, Moon, Plus, Shield, Smartphone, Sun } from 'lucide-react';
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
    demoRole,
    actorUid,
    currentDemoLeader,
    isGuestUser,
    capabilities,
    auditLogs,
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
  const [newTierTitle, setNewTierTitle] = useState('');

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
    'w-full rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-3 py-2 text-sm text-[#26364A] dark:text-[#F1F5F9] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#245BDB] disabled:opacity-65 disabled:cursor-not-allowed';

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
    <div className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-[#F5F8FC] dark:bg-[#0F172A] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {pushActive ? (
            <Bell className="w-4 h-4 text-[#16A36A]" />
          ) : (
            <BellOff className="w-4 h-4 text-[#64748B]" />
          )}
          <span className="text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9]">
            Device Push Notifications
          </span>
        </div>
        <span
          className={`text-[11px] font-semibold ${
            !pushSupported
              ? 'text-[#64748B]'
              : !isFcmConfigured
                ? 'text-[#DC4545]'
                : pushActive
                  ? 'text-[#16A36A]'
                  : pushPermission === 'denied'
                    ? 'text-[#DC4545]'
                    : 'text-[#E9A23B]'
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

      <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
        Receive real-time alerts for new leadership appointments, assigned duties, deadlines, and urgent notices even while switching tabs or using the installed app.
      </p>

      {effectivePushError && (
        <div
          role="alert"
          className="rounded-lg border border-[#DC4545]/30 bg-[#DC4545]/10 px-3 py-2 text-[11px] font-medium text-[#B91C1C] dark:text-[#FCA5A5]"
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
                className="rounded-lg bg-[#245BDB] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4BB8]"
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
                className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#182235] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF2FF] dark:hover:bg-white/10"
              >
                Pause Device Alerts
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={pushUpdating || pushPermission === 'denied'}
              onClick={handleEnableDeviceAlerts}
              className="rounded-lg bg-[#245BDB] disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4BB8]"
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
            <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3">
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Visiting Minister Profile
              </h2>
              <div className="flex items-center gap-3">
                <Avatar
                  name={currentDemoLeader.fullName}
                  src={currentDemoLeader.avatarUrl}
                  size="lg"
                />
                <div>
                  <p className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                    {currentDemoLeader.fullName}
                  </p>
                  <p className="text-xs text-[#245BDB] dark:text-[#60A5FA] font-semibold">
                    Guest Leader (Temporary Engagement)
                  </p>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {currentDemoLeader.email}
                  </p>
                </div>
              </div>
            </section>
          )}

          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
            <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
              Display Appearance
            </h2>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Theme Preference</p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Switch between Light Mode and Slate Dark Mode
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-2 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3.5 py-2 text-xs font-semibold hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20 shrink-0"
              >
                {theme === 'light' ? (
                  <>
                    <Moon className="w-4 h-4 text-[#245BDB]" />
                    Dark Mode
                  </>
                ) : (
                  <>
                    <Sun className="w-4 h-4 text-[#60A5FA]" />
                    Light Mode
                  </>
                )}
              </button>
            </div>
            <div className="pt-3 border-t border-[#DCE6F5] dark:border-[#27354D]">
              <PWAInstallButton variant="panel" />
            </div>
          </section>

          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3 lg:col-span-2">
            <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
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
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                  Church Profile & Identity
                </h2>
              </div>
              {!capabilities.canEditChurchSettings && (
                <span className="text-[11px] font-medium text-[#64748B] dark:text-[#94A3B8]">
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
                if (!cleanName || cleanName.length < 2) {
                  pushToast('Church name required', 'Enter a valid church or workspace name.', 'warning');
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
                    className="rounded-lg bg-[#245BDB] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1D4BB8]"
                  >
                    Save Church Profile
                  </button>
                </div>
              )}
            </form>
          </section>

          {/* Organizational Structure & Leadership Positions */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                  Six-Tier Permanent Leadership Hierarchy
                </h2>
              </div>
              <span className="text-[11px] font-semibold text-[#245BDB] dark:text-[#60A5FA]">
                Tier 1 Overseer Apex
              </span>
            </div>

            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              The Church Overseer is the highest operational authority in {activeChurch.shortName}. No permanent or custom role can be placed above the Church Overseer.
            </p>

            <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D] text-xs">
              {PERMANENT_HIERARCHY_TIERS.map((tier) => (
                <div key={tier.level} className="py-2.5 flex items-center justify-between gap-3">
                  <div>
                    <span className="font-mono text-[#245BDB] dark:text-[#60A5FA] font-semibold mr-2">
                      T{tier.level}
                    </span>
                    <span className="font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                      {tier.pluralTitle}
                    </span>
                    <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                      {tier.description}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {activeChurch.settings.hierarchyTiers.filter((t) => t.level >= 2).length > 0 && (
              <div className="pt-3 border-t border-[#DCE6F5] dark:border-[#27354D]">
                <p className="text-xs font-semibold text-[#26364A] dark:text-[#F1F5F9] mb-2">
                  Custom Operational Sub-Roles (Below Church Overseer)
                </p>
                <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D] text-xs">
                  {activeChurch.settings.hierarchyTiers
                    .filter((t) => t.level >= 2)
                    .map((tier) => (
                      <div key={tier.id} className="py-2 flex items-center justify-between gap-3">
                        <div>
                          <span className="font-mono text-[#64748B] dark:text-[#94A3B8] mr-2">
                            L{Math.max(2, tier.level)}
                          </span>
                          <span className="font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                            {tier.title}
                          </span>
                        </div>
                        <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {tier.canLeadMonthlyService ? 'Monthly Eligible' : 'Weekly / Team'}
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            )}

            {capabilities.canEditChurchSettings && (
              <form
                className="flex gap-2 pt-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const clean = newTierTitle.trim();
                  if (!clean) return;
                  if (clean.toLowerCase().includes('overseer') || clean.toLowerCase().includes('super')) {
                    pushToast(
                      'Protected governance tier',
                      'No custom title may supersede or duplicate the Church Overseer tier.',
                      'warning'
                    );
                    return;
                  }
                  const nextLevel = Math.max(
                    2,
                    activeChurch.settings.hierarchyTiers.length + 1
                  );
                  updateChurchSettings({
                    hierarchyTiers: [
                      ...activeChurch.settings.hierarchyTiers,
                      {
                        id: `tier-${Date.now()}`,
                        title: clean,
                        level: nextLevel,
                        canLeadMonthlyService: false,
                        canLeadWeeklyService: true,
                        canDelegateTasks: true,
                      },
                    ],
                  });
                  setNewTierTitle('');
                }}
              >
                <input
                  value={newTierTitle}
                  onChange={(e) => setNewTierTitle(e.target.value)}
                  placeholder="Add operational role below Church Overseer..."
                  className="flex-1 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-3 py-1.5 text-xs"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3 py-1.5 text-xs font-semibold hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20"
                >
                  <Plus className="w-3.5 h-3.5 text-[#245BDB] dark:text-[#60A5FA]" />
                  Add Role
                </button>
              </form>
            )}
          </section>

          {/* Service & Group Categories */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
            <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
              Service & Group Categories
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-5 text-xs">
              <div className="space-y-2.5">
                <p className="font-semibold">Service Categories</p>
                <ul className="space-y-1 text-[#64748B] dark:text-[#94A3B8]">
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
                      className="flex-1 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#245BDB] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4BB8]"
                    >
                      Add
                    </button>
                  </form>
                )}
              </div>

              <div className="space-y-2.5">
                <p className="font-semibold">Group Categories</p>
                <ul className="space-y-1 text-[#64748B] dark:text-[#94A3B8]">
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
                      className="flex-1 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-2.5 py-1.5 text-xs"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#245BDB] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1D4BB8]"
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
            <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3">
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Active Leader Profile
              </h2>
              <div className="flex items-center gap-3">
                <Avatar
                  name={currentDemoLeader.fullName}
                  src={currentDemoLeader.avatarUrl}
                  size="lg"
                />
                <div>
                  <p className="font-heading text-sm font-bold text-[#26364A] dark:text-[#F1F5F9]">
                    {currentDemoLeader.fullName}
                  </p>
                  <p className="text-xs text-[#245BDB] dark:text-[#60A5FA] font-semibold">
                    Active View: {demoRole}
                  </p>
                  <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {currentDemoLeader.email}
                  </p>
                </div>
              </div>
            </section>
          )}

          {/* Theme & Interface Preferences */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-4">
            <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
              Theme & Interface Preferences
            </h2>
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-semibold">Display Appearance</p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Switch between Clean Light Mode and Slate Dark Mode
                </p>
              </div>
              <button
                type="button"
                onClick={toggleTheme}
                className="inline-flex items-center gap-2 rounded-lg border border-[#DCE6F5] dark:border-[#27354D] px-3.5 py-2 text-xs font-semibold hover:bg-[#EAF2FF] dark:hover:bg-[#245BDB]/20 shrink-0"
              >
                {theme === 'light' ? (
                  <>
                    <Moon className="w-4 h-4 text-[#245BDB]" />
                    Dark Mode
                  </>
                ) : (
                  <>
                    <Sun className="w-4 h-4 text-[#60A5FA]" />
                    Light Mode
                  </>
                )}
              </button>
            </div>

            <div className="pt-3 border-t border-[#DCE6F5] dark:border-[#27354D] space-y-3 text-xs">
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
                  className="rounded-lg border border-[#DCE6F5] dark:border-[#27354D] bg-white dark:bg-[#0F172A] px-2.5 py-1.5 font-semibold disabled:opacity-60"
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
                  className="rounded border-[#DCE6F5] text-[#245BDB] focus:ring-[#245BDB] disabled:opacity-60"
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
                  className="rounded border-[#DCE6F5] text-[#245BDB] focus:ring-[#245BDB] disabled:opacity-60"
                />
              </label>
            </div>
          </section>

          {/* Notification Preferences */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3">
            <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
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
                    className="rounded border-[#DCE6F5] text-[#245BDB] focus:ring-[#245BDB]"
                  />
                </label>
              ))}
            </div>
          </section>

          {/* PWA Application Status */}
          <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
              <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                Installable Web App (PWA)
              </h2>
            </div>
            <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
              ShepherdDesk includes a Web App Manifest, Service Worker, and standalone display support for desktop and mobile devices.
            </p>
            <PWAInstallButton variant="panel" />
          </section>

          {/* Overseer-Only Read-Only Audit Trail */}
          {capabilities.canRevokeDelegations && (
            <section className="rounded-xl bg-white dark:bg-[#182235] border border-[#DCE6F5] dark:border-[#27354D] p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-[#245BDB] dark:text-[#60A5FA]" />
                  <h2 className="font-heading text-base font-bold text-[#26364A] dark:text-[#F1F5F9]">
                    Workspace Audit Trail
                  </h2>
                </div>
                <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Read-only
                </span>
              </div>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  No operational audit events recorded yet for this workspace.
                </p>
              ) : (
                <div className="divide-y divide-[#DCE6F5] dark:divide-[#27354D] max-h-72 overflow-y-auto">
                  {auditLogs.slice(0, 20).map((entry) => (
                    <div key={entry.id} className="py-2.5 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#26364A] dark:text-[#F1F5F9]">
                          {entry.action}
                        </span>
                        <span className="text-[11px] text-[#64748B] dark:text-[#94A3B8] tabular-nums">
                          {String(entry.createdAt || '').slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                      <p className="text-[#64748B] dark:text-[#94A3B8]">{entry.summary}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
