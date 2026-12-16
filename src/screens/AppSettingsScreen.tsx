import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import type {
  AppSettings,
  ProviderId,
  ProviderStatusState,
  ProviderTestResult,
  SystemCapabilities,
  UsageCounters,
} from '../types.ts';
import { clearAllLocalMedia, getStorageEstimateInfo } from '../utils/storage.ts';

interface AppSettingsScreenProps {
  settings: AppSettings;
  usage: UsageCounters;
  capabilities: SystemCapabilities | null;
  onSaveSettings: (next: AppSettings) => void;
  onResetUsage: () => void;
}

const STATUS_META: Record<
  ProviderStatusState,
  { label: string; colorClass: string }
> = {
  connected: { label: 'Connected', colorClass: 'text-emerald-700' },
  not_connected: { label: 'NOT CONNECTED', colorClass: 'text-amber-700' },
  testing: { label: 'Testing...', colorClass: 'text-blue-700' },
  failed: { label: 'Failed', colorClass: 'text-red-700' },
  configuration_required: { label: 'Configuration Required', colorClass: 'text-amber-700' },
};

const ENV_HINT: Record<ProviderId, string> = {
  gemini: 'GEMINI_API_KEY (AI Studio Secrets)',
  groq: 'GROQ_API_KEY (Server Secret)',
  assemblyai: 'ASSEMBLYAI_API_KEY (Server Secret)',
  nara: 'NARA_MINI_URL (Public HTTPS endpoint in Secrets)',
  cloudflare: 'CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID (Optional)',
};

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
  const [providers, setProviders] = useState<ProviderTestResult[]>([]);
  const [testingAll, setTestingAll] = useState(false);
  const [storageInfo, setStorageInfo] = useState<{ usedMB: number; quotaMB: number } | null>(null);
  const [cacheCleared, setCacheCleared] = useState(false);

  useEffect(() => {
    void getStorageEstimateInfo().then(setStorageInfo);
    const qs = settings.naraEndpointUrl
      ? `?naraUrl=${encodeURIComponent(settings.naraEndpointUrl)}`
      : '';
    fetch(`/api/providers/status${qs}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.providers) setProviders(data.providers);
      })
      .catch(() => undefined);
  }, [settings.naraEndpointUrl]);

  async function testSingleProvider(providerId: ProviderId) {
    setProviders((prev) =>
      prev.map((p) =>
        p.provider === providerId
          ? { ...p, status: 'testing', message: 'Running live connection & auth test...' }
          : p
      )
    );

    try {
      const res = await fetch(`/api/providers/test/${providerId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ naraUrl: naraUrl.trim() || undefined }),
      });
      const result = (await res.json()) as ProviderTestResult;
      setProviders((prev) =>
        prev.map((p) => (p.provider === providerId ? result : p))
      );
    } catch (err) {
      setProviders((prev) =>
        prev.map((p) =>
          p.provider === providerId
            ? {
                ...p,
                status: 'failed',
                ok: false,
                message: err instanceof Error ? err.message : 'Test request failed.',
              }
            : p
        )
      );
    }
  }

  async function testAllProviders() {
    setTestingAll(true);
    for (const p of providers) {
      await testSingleProvider(p.provider);
    }
    setTestingAll(false);
  }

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
        setNaraStatus({ ok: true, msg: data.message || 'Endpoint verified and saved.' });
      } else {
        setNaraStatus({ ok: false, msg: data.error || 'Endpoint unreachable.' });
      }
      await testSingleProvider('nara');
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
        <h1 className="text-xl sm:text-2xl font-bold text-slate-900">App Settings & API Connections</h1>
        <p className="text-sm text-slate-600 myanmar-text mt-1">
          AI Provider တစ်ခုချင်းစီ၏ ချိတ်ဆက်မှုအခြေအနေ၊ API Key လုံခြုံရေး၊ Default Export Settings နှင့် Local Storage များကို စီမံပါ။
        </p>
      </div>

      {/* API Connection Dashboard */}
      <section className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">API Connection Dashboard</h2>
            <p className="text-xs text-slate-600 myanmar-text">
              Provider တစ်ခုချင်းစီကို အမှန်တကယ် Live Test စစ်ဆေးနိုင်ပြီး မအောင်မြင်သေးသော Service များကို Connected ဟု မပြပါ။
            </p>
          </div>
          <button
            type="button"
            disabled={testingAll || providers.length === 0}
            onClick={() => void testAllProviders()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${testingAll ? 'animate-spin' : ''}`} />
            <span>{testingAll ? 'Testing All...' : 'Test All Connections'}</span>
          </button>
        </div>

        <div className="divide-y divide-slate-100">
          {providers.map((p) => {
            const meta = STATUS_META[p.status];
            const isTesting = p.status === 'testing';
            return (
              <div
                key={p.provider}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">{p.name}</h3>
                    <span className="text-slate-300" aria-hidden="true">·</span>
                    <span className={`inline-flex items-center gap-1 text-xs font-semibold ${meta.colorClass}`}>
                      {p.status === 'connected' && <CheckCircle2 className="w-3.5 h-3.5" />}
                      {p.status === 'testing' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      {p.status === 'failed' && <XCircle className="w-3.5 h-3.5" />}
                      {p.status === 'configuration_required' && <AlertTriangle className="w-3.5 h-3.5" />}
                      <span>{meta.label}</span>
                    </span>
                  </div>

                  <p className="text-xs text-slate-600">{p.message}</p>
                  {p.details && <p className="text-xs text-slate-500">{p.details}</p>}
                  <p className="text-[11px] font-mono text-slate-400">
                    Secret / Access: {ENV_HINT[p.provider]}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isTesting || testingAll}
                  onClick={() => void testSingleProvider(p.provider)}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 min-h-[44px] rounded-xl border border-slate-200 hover:border-blue-400 bg-white text-xs font-semibold text-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {isTesting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 text-blue-600" />
                  )}
                  <span>Test Connection</span>
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* API Key Security & Free Tier Cost Transparency */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-blue-600" />
          <h2 className="text-base font-semibold text-slate-900">
            API Key Security & Free Tier Usage
          </h2>
        </div>

        <p className="text-xs sm:text-sm text-slate-600 myanmar-text leading-relaxed">
          API Key များကို Source Code၊ GitHub Repository သို့မဟုတ် Browser LocalStorage ထဲတွင် လုံးဝသိမ်းဆည်းမထားပါ။ Server-side Environment Secrets (Settings &gt; Secrets) မှတစ်ဆင့်သာ Backend Proxy Routes (`/api/*`) ဖြင့် လုံခြုံစွာ ခေါ်ဆိုပြီး Log များတွင် Key များမပေါ်အောင် ကာကွယ်ထားပါသည်။
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-slate-100 text-xs">
          <div>
            <p className="text-slate-500">Gemini Server Secret</p>
            <p className={`font-semibold mt-0.5 ${capabilities?.geminiConfigured ? 'text-emerald-700' : 'text-amber-700'}`}>
              {capabilities?.geminiConfigured ? 'Configured in Secrets' : 'Not Configured'}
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

      {/* Nara Mini V1 Secure HTTPS Endpoint Configuration */}
      <section className="bg-white border border-slate-200 rounded-2xl p-5 sm:p-6 space-y-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">Nara Mini V1 Secure HTTPS Setup</h2>
            <span className="text-xs font-semibold text-amber-700">
              {naraUrl.trim().startsWith('https://') || capabilities?.naraConfigured
                ? 'HTTPS URL Configured'
                : 'NOT CONNECTED'}
            </span>
          </div>
          <p className="text-xs text-slate-600 myanmar-text leading-relaxed">
            Nara Mini V1 (YeeNyunn/nara-mini-v1) သည် Public SaaS API မရှိသေးပါ။ Google AI Studio Security အရ localhost, 127.0.0.1 နှင့် Private IP များကို ပိတ်ထားသဖြင့် Public HTTPS Server (<code className="font-mono">https://...</code>) တွင် Deploy လုပ်ပြီး <code className="font-mono">NARA_MINI_URL</code> ဖြင့်သာ ချိတ်ဆက်ရပါမည်။
          </p>
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 text-xs text-slate-600 space-y-1">
            <p className="font-semibold text-slate-800">How to deploy &amp; expose Nara Mini V1 securely:</p>
            <p>1. Containerize the Nara Mini V1 FastAPI/ONNX server and deploy to Google Cloud Run, Fly.io, or a VPS behind Nginx/Caddy TLS (or expose via Cloudflare Tunnel HTTPS).</p>
            <p>2. Set <span className="font-mono font-semibold">NARA_MINI_URL</span> in AI Studio Settings &gt; Secrets to your public <span className="font-mono">https://.../tts</span> endpoint, or paste it below to verify live WAV output.</p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <input
            type="url"
            value={naraUrl}
            onChange={(e) => setNaraUrl(e.target.value)}
            placeholder="https://your-nara-mini-host.example.com/tts"
            className="flex-1 px-3.5 py-2.5 min-h-[44px] rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-none text-sm font-mono"
          />
          <button
            type="button"
            disabled={testingNara}
            onClick={() => void testNaraConnection()}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs sm:text-sm font-semibold cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${testingNara ? 'animate-spin' : ''}`} />
            <span>Test &amp; Save HTTPS URL</span>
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
                  className={`py-2 min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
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
