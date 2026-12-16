import React, { useEffect, useState } from 'react';
import { CheckCircle2, HardDrive, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import type { AppSettings, SystemCapabilities, UsageCounters } from '../types.ts';
import { clearAllLocalMedia, getStorageEstimateInfo } from '../utils/storage.ts';

interface AppSettingsScreenProps {
  settings: AppSettings;
  usage: UsageCounters;
  capabilities: SystemCapabilities | null;
  onSaveSettings: (next: AppSettings) => void;
  onResetUsage: () => void;
}

export const AppSettingsScreen: React.FC<AppSettingsScreenProps> = ({
  settings,
  usage,
  capabilities,
  onSaveSettings,
  onResetUsage,
}) => {
  const [naraUrl, setNaraUrl] = useState(settings.naraEndpointUrl || '');
  const [naraStatus, setNaraStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [testingNara, setTestingNara] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{ usedMB: number; quotaMB: number } | null>(null);
  const [cacheCleared, setCacheCleared] = useState(false);

  useEffect(() => {
    void getStorageEstimateInfo().then(setStorageInfo);
  }, []);

  async function testNaraConnection() {
    setTestingNara(true);
    setNaraStatus(null);
    try {
      const res = await fetch('/api/nara/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: naraUrl }),
      });
      const data = await res.json();
      if (data.ok) {
        onSaveSettings({ ...settings, naraEndpointUrl: naraUrl.trim() });
        setNaraStatus({ ok: true, msg: 'Endpoint reachable and saved.' });
      } else {
        setNaraStatus({ ok: false, msg: data.error || 'Endpoint unreachable.' });
      }
    } catch (err) {
      setNaraStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingNara(false);
    }
  }

  async function handleClearMediaCache() {
    await clearAllLocalMedia();
    setCacheCleared(true);
    const est = await getStorageEstimateInfo();
    setStorageInfo(est);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">App Settings & Cost Control</h1>
        <p className="text-sm text-slate-600 myanmar-text mt-1">
          API Quota စီမံခန့်ခွဲမှု၊ Voice Engine ချိတ်ဆက်မှု၊ Default Export Settings နှင့် Local Storage များကို ချိန်ညှိပါ။
        </p>
      </div>

      {/* API & Free Tier Cost Transparency */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-blue-600" />
          <h2 className="text-base font-semibold text-slate-900">
            API Configuration & Free Tier Transparency
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 myanmar-text leading-relaxed">
          API Key များကို Source Code သို့မဟုတ် Browser ထဲတွင် လုံးဝသိမ်းဆည်းမထားပါ။ Server-side Environment Secret မှတစ်ဆင့်သာ လုံခြုံစွာ အသုံးပြုပြီး Free Tier Model များကို ဦးစားပေး ချိတ်ဆက်ထားပါသည်။
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-100 text-xs">
          <div>
            <p className="text-slate-500">Server AI Status</p>
            <p className={`font-semibold mt-0.5 ${capabilities?.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {capabilities?.geminiConfigured ? 'Connected via Secrets' : 'Not Configured'}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Video & Script Model</p>
            <p className="font-mono font-semibold text-slate-900 mt-0.5">
              {capabilities?.freeTierModels.analysis || 'gemini-4-hydrogen'}
            </p>
          </div>
          <div>
            <p className="text-slate-500">Session Calls (Analysis / Script)</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
              {usage.analysisCalls} / {usage.scriptCalls}
            </p>
          </div>
          <div>
            <p className="text-slate-500">TTS Calls & Characters</p>
            <p className="font-mono font-semibold text-slate-900 tabular-nums mt-0.5">
              {usage.ttsCalls} calls · {usage.ttsCharacters.toLocaleString()} chars
            </p>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={onResetUsage}
            className="text-xs font-semibold text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            Reset Session Usage Counters
          </button>
        </div>
      </section>

      {/* Nara Mini V1 External Endpoint Configuration */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">Nara Mini V1 TTS Integration</h2>
          <p className="text-xs text-slate-600 myanmar-text mt-1">
            Nara Mini V1 သည် ဤ Runtime တွင် တိုက်ရိုက်မပါဝင်သောကြောင့် ကိုယ်ပိုင် Nara Mini V1 HTTP TTS Server ရှိပါက Endpoint URL ထည့်သွင်းစမ်းသပ်နိုင်ပါသည်။
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="url"
            value={naraUrl}
            onChange={(e) => setNaraUrl(e.target.value)}
            placeholder="https://your-nara-mini-v1-host/tts"
            className="flex-1 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-none text-sm font-mono"
          />
          <button
            type="button"
            disabled={testingNara}
            onClick={() => void testNaraConnection()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${testingNara ? 'animate-spin' : ''}`} />
            <span>Test & Save URL</span>
          </button>
        </div>

        {naraStatus && (
          <p className={`text-xs font-medium ${naraStatus.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
            {naraStatus.msg}
          </p>
        )}
      </section>

      {/* Default Studio Preferences & UI Language */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-5">
        <h2 className="text-base font-semibold text-slate-900">Studio Preferences</h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600">UI Navigation Language</label>
            <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 rounded-xl">
              {(['mm', 'en'] as const).map((lang) => (
                <button
                  key={lang}
                  type="button"
                  onClick={() => onSaveSettings({ ...settings, uiLanguage: lang })}
                  className={`py-2 min-h-[38px] rounded-lg text-xs font-semibold cursor-pointer ${
                    settings.uiLanguage === lang ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
                  }`}
                >
                  {lang === 'mm' ? 'မြန်မာ' : 'English'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600">Default Aspect Ratio</label>
            <select
              value={settings.defaultRenderSettings.aspectRatio}
              onChange={(e) =>
                onSaveSettings({
                  ...settings,
                  defaultRenderSettings: {
                    ...settings.defaultRenderSettings,
                    aspectRatio: e.target.value as AppSettings['defaultRenderSettings']['aspectRatio'],
                  },
                })
              }
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-sm"
            >
              <option value="16:9">16:9 (Landscape)</option>
              <option value="9:16">9:16 (Vertical Shorts)</option>
              <option value="1:1">1:1 (Square)</option>
              <option value="4:5">4:5 (Portrait)</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-600">Default Resolution</label>
            <select
              value={settings.defaultRenderSettings.resolution}
              onChange={(e) =>
                onSaveSettings({
                  ...settings,
                  defaultRenderSettings: {
                    ...settings.defaultRenderSettings,
                    resolution: e.target.value as AppSettings['defaultRenderSettings']['resolution'],
                  },
                })
              }
              className="w-full px-3 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 text-sm"
            >
              <option value="480p">480p</option>
              <option value="720p">720p (HD)</option>
              <option value="1080p">1080p (Full HD)</option>
            </select>
          </div>
        </div>
      </section>

      {/* Local Device Storage Management */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <HardDrive className="w-5 h-5 text-blue-600 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900">Local Project & Media Storage</h2>
            <p className="text-xs text-slate-500 tabular-nums">
              {storageInfo
                ? `Using ${storageInfo.usedMB} MB of ${storageInfo.quotaMB} MB browser storage`
                : 'Stored locally in IndexedDB on this device'}
            </p>
            {cacheCleared && (
              <p className="inline-flex items-center gap-1 text-xs text-emerald-700 font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Media blob cache cleared (project metadata preserved).</span>
              </p>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleClearMediaCache()}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl border border-slate-200 hover:border-red-300 hover:bg-red-50 text-slate-700 hover:text-red-700 text-xs font-semibold cursor-pointer"
        >
          <Trash2 className="w-4 h-4" />
          <span>Clear Cached Video/Audio Blobs</span>
        </button>
      </section>
    </div>
  );
};
