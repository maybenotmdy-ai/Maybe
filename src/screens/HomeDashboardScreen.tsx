import React from 'react';
import {
  ArrowRight,
  Captions,
  CheckCircle2,
  Film,
  FolderOpen,
  Mic,
  PlayCircle,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { RecapProject, ScreenId, SystemCapabilities } from '../types.ts';
import { formatBytes, formatTime } from '../utils/timelineSync.ts';

interface HomeDashboardScreenProps {
  projects: RecapProject[];
  activeProject: RecapProject | null;
  capabilities: SystemCapabilities | null;
  onNewProject: () => void;
  onOpenProject: (project: RecapProject, targetScreen?: ScreenId) => void;
  onNavigate: (screen: ScreenId) => void;
}

function getNextScreenForProject(project: RecapProject): ScreenId {
  if (project.renderOutput) return 'export';
  if (project.subtitles.length > 0) return 'preview';
  if (project.segments.some((s) => s.audioId)) return 'subtitles';
  if (project.segments.length > 0) return 'voiceover';
  if (project.analysis) return 'script';
  if (project.video) return 'analyze';
  return 'import';
}

export const HomeDashboardScreen: React.FC<HomeDashboardScreenProps> = ({
  projects,
  activeProject,
  capabilities,
  onNewProject,
  onOpenProject,
  onNavigate,
}) => {
  const recentProjects = projects.slice(0, 4);

  return (
    <div className="space-y-8">
      {/* Hero Workspace Banner */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-6">
        <div className="space-y-3 max-w-2xl">
          <p className="text-xs font-semibold text-blue-600">
            AI Myanmar Movie Recap Studio
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold text-slate-900 tracking-tight myanmar-text text-balance">
            ရုပ်ရှင် Video မှ သဘာဝကျသော မြန်မာ Movie Recap Video ဖန်တီးပါ
          </h1>
          <p className="text-sm sm:text-base text-slate-600 myanmar-text leading-relaxed">
            Video ဖိုင်ထည့်သွင်းရုံဖြင့် AI က ဇာတ်လမ်းအစဉ်လိုက်နှင့် ဇာတ်ကောင်များကို နားလည်သုံးသပ်ပေးပြီး နေ့စဉ်သုံး မြန်မာစကားပြော Script၊ အချိန်ကိုက် AI Voiceover၊ Noto Sans Myanmar Subtitle နှင့် MP4 Video အထိ တစ်နေရာတည်းတွင် ဖန်တီးနိုင်ပါသည်။
          </p>
          <div className="pt-2 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onNewProject}
              className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold transition-colors cursor-pointer"
            >
              <Upload className="w-4 h-4" />
              <span>Video အသစ်ဖြင့် စတင်ရန်</span>
            </button>
            {activeProject && (
              <button
                type="button"
                onClick={() => onNavigate(getNextScreenForProject(activeProject))}
                className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 text-sm font-semibold transition-colors cursor-pointer"
              >
                <PlayCircle className="w-4 h-4" />
                <span>လက်ရှိ Project ဆက်လုပ်ရန်</span>
              </button>
            )}
          </div>
        </div>

        {/* Clean System Readiness Summary */}
        <div className="bg-slate-50 border border-slate-200/80 rounded-xl p-4 sm:p-5 lg:w-80 shrink-0 space-y-3">
          <h2 className="text-xs font-semibold text-slate-500">Engine & Runtime Status</h2>
          <div className="space-y-2.5 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Gemini Video & Script</span>
              <span className={capabilities?.geminiConfigured ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                {capabilities ? (capabilities.geminiConfigured ? 'Ready' : 'Key Missing') : 'Checking...'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Myanmar Voice TTS</span>
              <span className={capabilities?.geminiConfigured ? 'text-emerald-700 font-medium' : 'text-slate-500 font-medium'}>
                Gemini Flash TTS
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">Nara Mini V1 (TTS)</span>
              <span className={capabilities?.naraConfigured ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                {capabilities ? (capabilities.naraConfigured ? 'HTTPS Configured' : 'NOT CONNECTED') : 'Checking...'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-600">FFmpeg + Noto Myanmar</span>
              <span className={capabilities?.ffmpegAvailable && capabilities?.notoMyanmarAvailable ? 'text-emerald-700 font-medium' : 'text-amber-700 font-medium'}>
                {capabilities ? (capabilities.ffmpegAvailable ? 'Active' : 'Unavailable') : 'Checking...'}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* Workflow Overview Grid */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">လုပ်ဆောင်မှု အဆင့်ဆင့်</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[
            {
              step: '01. Video Import & Analysis',
              desc: 'Android ဖုန်းမှ Video ထည့်သွင်းပြီး AI ဖြင့် ဇာတ်လမ်းအစဉ်လိုက်နှင့် Scene များကို ခွဲခြားသုံးသပ်ပါ။',
              icon: Sparkles,
              screen: 'import' as ScreenId,
            },
            {
              step: '02. Natural Myanmar Script',
              desc: 'စာအုပ်ဆန်မှုမရှိဘဲ လူတစ်ယောက်ပြောသလို သဘာဝကျသည့် မြန်မာစကားပြော Recap Script ထုတ်ယူပါ။',
              icon: Film,
              screen: 'script' as ScreenId,
            },
            {
              step: '03. Voiceover & Timing Sync',
              desc: 'Male/Female အသံရွေးချယ်ပြီး တကယ့်အသံကြာချိန်အတိုင်း Video Timeline နှင့် တိကျစွာ ချိတ်ဆက်ပါ။',
              icon: Mic,
              screen: 'voiceover' as ScreenId,
            },
            {
              step: '04. Subtitles & MP4 Export',
              desc: 'Noto Sans Myanmar စာတန်းထိုးများ ချိန်ညှိပြီး Preview စစ်ဆေးကာ MP4 ဖိုင်အဖြစ် Render သိမ်းဆည်းပါ။',
              icon: Captions,
              screen: 'render' as ScreenId,
            },
          ].map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.step}
                type="button"
                onClick={() => onNavigate(card.screen)}
                className="text-left bg-white border border-slate-200 hover:border-blue-300 rounded-2xl p-5 transition-colors flex flex-col justify-between gap-4 cursor-pointer"
              >
                <div className="space-y-2.5">
                  <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-semibold text-slate-900">{card.step}</h3>
                  <p className="text-xs text-slate-600 myanmar-text leading-relaxed">{card.desc}</p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600">
                  <span>ဖွင့်ရန်</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Projects */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-base font-semibold text-slate-900">မကြာသေးမီ Project များ</h2>
          {projects.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigate('history')}
              className="text-xs font-semibold text-blue-600 hover:text-blue-700 cursor-pointer"
            >
              အားလုံးကြည့်ရန် ({projects.length})
            </button>
          )}
        </div>

        {recentProjects.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-2xl p-8 text-center space-y-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
              <FolderOpen className="w-5 h-5" />
            </div>
            <p className="text-sm font-semibold text-slate-900 myanmar-text">
              သိမ်းဆည်းထားသော Project မရှိသေးပါ
            </p>
            <p className="text-xs text-slate-500 myanmar-text max-w-md mx-auto">
              Video ဖိုင်တစ်ခုကို Import လုပ်ပြီး AI Movie Recap ဖန်တီးမှုကို စတင်လိုက်ပါ။ Project အားလုံးကို စက်ထဲတွင် အလိုအလျောက် သိမ်းဆည်းပေးပါမည်။
            </p>
            <div className="pt-1">
              <button
                type="button"
                onClick={onNewProject}
                className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer"
              >
                <span>ပထမဆုံး Project စတင်ရန်</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {recentProjects.map((proj) => (
              <button
                key={proj.id}
                type="button"
                onClick={() => onOpenProject(proj, getNextScreenForProject(proj))}
                className="text-left bg-white border border-slate-200 hover:border-blue-300 rounded-2xl p-4 flex items-center gap-4 transition-colors cursor-pointer"
              >
                <div className="w-24 h-16 rounded-xl bg-slate-100 overflow-hidden shrink-0 flex items-center justify-center">
                  {proj.video?.thumbnailDataUrl ? (
                    <img
                      src={proj.video.thumbnailDataUrl}
                      alt={proj.name}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Film className="w-5 h-5 text-slate-400" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900 truncate">{proj.name}</h3>
                    {proj.renderOutput && (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                    <span className="capitalize">{proj.status}</span>
                    {proj.video && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{formatTime(proj.video.durationSec)}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatBytes(proj.video.fileSize)}</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {new Date(proj.updatedAt).toLocaleDateString()}
                  </p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
