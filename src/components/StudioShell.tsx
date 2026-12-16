import React from 'react';
import {
  Captions,
  Download,
  Film,
  FolderClock,
  Home,
  Mic,
  PlaySquare,
  Plus,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { RecapProject, ScreenId } from '../types.ts';

interface StudioShellProps {
  currentScreen: ScreenId;
  onNavigate: (screen: ScreenId) => void;
  onNewProject: () => void;
  activeProject: RecapProject | null;
  uiLanguage: 'mm' | 'en';
  children: React.ReactNode;
}

const WORKFLOW_ITEMS: Array<{
  id: ScreenId;
  labelMm: string;
  labelEn: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'import', labelMm: '၁. Video ထည့်ရန်', labelEn: '1. Import', icon: Upload },
  { id: 'analyze', labelMm: '၂. ဇာတ်လမ်းသုံးသပ်', labelEn: '2. Analyze', icon: Sparkles },
  { id: 'script', labelMm: '၃. Recap စာသား', labelEn: '3. Script', icon: Film },
  { id: 'voiceover', labelMm: '၄. အသံထည့်ရန်', labelEn: '4. Voiceover', icon: Mic },
  { id: 'subtitles', labelMm: '၅. စာတန်းထိုး', labelEn: '5. Subtitles', icon: Captions },
  { id: 'preview', labelMm: '၆. အစမ်းကြည့်', labelEn: '6. Preview', icon: PlaySquare },
  { id: 'render', labelMm: '၇. Render လုပ်', labelEn: '7. Render', icon: SlidersHorizontal },
  { id: 'export', labelMm: '၈. MP4 သိမ်းရန်', labelEn: '8. Export', icon: Download },
];

export const StudioShell: React.FC<StudioShellProps> = ({
  currentScreen,
  onNavigate,
  onNewProject,
  activeProject,
  uiLanguage,
  children,
}) => {
  const isWorkflowScreen = WORKFLOW_ITEMS.some((item) => item.id === currentScreen);

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar (Strict 3-zone contract: Brand — Nav Links — Primary CTA) */}
      <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-4 lg:px-6 flex items-center justify-between gap-8">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="text-lg font-bold tracking-tight text-slate-900 hover:text-blue-600 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          NT Recap
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => onNavigate('home')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              currentScreen === 'home'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            {uiLanguage === 'mm' ? 'ပင်မစာမျက်နှာ' : 'Home'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate(activeProject ? 'import' : 'import')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              isWorkflowScreen
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            {uiLanguage === 'mm' ? 'ဖန်တီးခန်း' : 'Studio'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              currentScreen === 'history'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            {uiLanguage === 'mm' ? 'Project မှတ်တမ်း' : 'Projects'}
          </button>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className={`whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
              currentScreen === 'settings'
                ? 'border-blue-600 text-blue-700'
                : 'border-transparent hover:text-slate-900'
            }`}
          >
            {uiLanguage === 'mm' ? 'ဆက်တင်များ' : 'Settings'}
          </button>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onNewProject}
            className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white text-xs sm:text-sm font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{uiLanguage === 'mm' ? 'Recap အသစ်' : 'New Recap'}</span>
          </button>
        </div>
      </header>

      <div className="flex-1 flex max-w-[1440px] w-full mx-auto">
        {/* Desktop Studio Sidebar */}
        <aside className="hidden lg:flex flex-col w-64 shrink-0 border-r border-slate-200 bg-white px-3 py-5 gap-6">
          <div>
            <p className="px-3 mb-2 text-xs font-semibold text-slate-400">
              {uiLanguage === 'mm' ? 'အဓိကနေရာများ' : 'Workspace'}
            </p>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => onNavigate('home')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  currentScreen === 'home'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Home className="w-4 h-4 shrink-0" />
                <span className="truncate">{uiLanguage === 'mm' ? 'Home Dashboard' : 'Home Dashboard'}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('history')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  currentScreen === 'history'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <FolderClock className="w-4 h-4 shrink-0" />
                <span className="truncate">{uiLanguage === 'mm' ? 'Project History' : 'Project History'}</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('settings')}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                  currentScreen === 'settings'
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Settings className="w-4 h-4 shrink-0" />
                <span className="truncate">{uiLanguage === 'mm' ? 'App Settings' : 'App Settings'}</span>
              </button>
            </div>
          </div>

          <div className="border-t border-slate-100 pt-4">
            <div className="px-3 mb-2 flex items-center justify-between gap-2">
              <p className="text-xs font-semibold text-slate-400">
                {uiLanguage === 'mm' ? 'Recap အဆင့်များ' : 'Recap Pipeline'}
              </p>
              {activeProject && (
                <span className="text-[11px] text-slate-500 truncate max-w-[110px]">
                  {activeProject.name}
                </span>
              )}
            </div>
            <div className="space-y-1">
              {WORKFLOW_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = currentScreen === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onNavigate(item.id)}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-600 hover:bg-blue-50/70 hover:text-blue-700'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{uiLanguage === 'mm' ? item.labelMm : item.labelEn}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>

        {/* Main Content Viewport */}
        <main className="flex-1 min-w-0 pb-24 lg:pb-10">
          {/* Mobile Horizontal Workflow Bar when inside Studio */}
          {isWorkflowScreen && (
            <div className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 overflow-x-auto">
              <div className="flex items-center gap-1.5 min-w-max">
                {WORKFLOW_ITEMS.map((item) => {
                  const active = currentScreen === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => onNavigate(item.id)}
                      className={`px-3 py-2 min-h-[38px] rounded-lg text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                        active
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-100 text-slate-600 hover:bg-blue-50 hover:text-blue-700'
                      }`}
                    >
                      {uiLanguage === 'mm' ? item.labelMm : item.labelEn}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="p-4 sm:p-6 lg:p-8 max-w-6xl mx-auto">{children}</div>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar (Thumb Zone, <= 15% aggregate sticky height with top header) */}
      <nav className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-white/95 backdrop-blur-md border-t border-slate-200 grid grid-cols-4 items-center">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors cursor-pointer ${
            currentScreen === 'home' ? 'text-blue-600' : 'text-slate-500'
          }`}
        >
          <Home className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Home</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate(isWorkflowScreen ? currentScreen : 'import')}
          className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors cursor-pointer ${
            isWorkflowScreen ? 'text-blue-600' : 'text-slate-500'
          }`}
        >
          <Film className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Studio</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('history')}
          className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors cursor-pointer ${
            currentScreen === 'history' ? 'text-blue-600' : 'text-slate-500'
          }`}
        >
          <FolderClock className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Projects</span>
        </button>
        <button
          type="button"
          onClick={() => onNavigate('settings')}
          className={`flex flex-col items-center justify-center h-full min-h-[44px] transition-colors cursor-pointer ${
            currentScreen === 'settings' ? 'text-blue-600' : 'text-slate-500'
          }`}
        >
          <Settings className="w-5 h-5" />
          <span className="text-[10px] font-medium mt-0.5">Settings</span>
        </button>
      </nav>
    </div>
  );
};
