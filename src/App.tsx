import { useEffect, useState } from 'react';
import { StudioShell } from './components/StudioShell.tsx';
import { AppSettingsScreen } from './screens/AppSettingsScreen.tsx';
import { ExportDownloadScreen } from './screens/ExportDownloadScreen.tsx';
import { HomeDashboardScreen } from './screens/HomeDashboardScreen.tsx';
import { ProjectHistoryScreen } from './screens/ProjectHistoryScreen.tsx';
import { RecapScriptScreen } from './screens/RecapScriptScreen.tsx';
import { RenderProgressScreen } from './screens/RenderProgressScreen.tsx';
import { SubtitleEditorScreen } from './screens/SubtitleEditorScreen.tsx';
import { VideoAnalysisScreen } from './screens/VideoAnalysisScreen.tsx';
import { VideoImportScreen } from './screens/VideoImportScreen.tsx';
import { VideoPreviewStudioScreen } from './screens/VideoPreviewStudioScreen.tsx';
import { VoiceoverStudioScreen } from './screens/VoiceoverStudioScreen.tsx';
import type {
  AppSettings,
  RecapProject,
  ScreenId,
  SystemCapabilities,
  UsageCounters,
} from './types.ts';
import {
  DEFAULT_USAGE,
  deleteProjectFromDb,
  getActiveProjectId,
  loadAppSettings,
  loadProjectsFromDb,
  loadUsageCounters,
  saveAppSettings,
  saveProjectToDb,
  saveUsageCounters,
  setActiveProjectId,
} from './utils/storage.ts';

function createFreshProject(settings: AppSettings): RecapProject {
  const now = Date.now();
  return {
    id: `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
    name: `Recap Project ${new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
    createdAt: now,
    updatedAt: now,
    status: 'imported',
    scriptStyle: 'natural',
    segments: [],
    voiceSettings: { ...settings.defaultVoice },
    subtitles: [],
    subtitleStyle: { ...settings.defaultSubtitleStyle },
    renderSettings: { ...settings.defaultRenderSettings },
  };
}

export default function App() {
  const [screen, setScreen] = useState<ScreenId>('home');
  const [settings, setSettings] = useState<AppSettings>(() => loadAppSettings());
  const [usage, setUsage] = useState<UsageCounters>(() => loadUsageCounters());
  const [projects, setProjects] = useState<RecapProject[]>([]);
  const [activeProject, setActiveProject] = useState<RecapProject | null>(null);
  const [capabilities, setCapabilities] = useState<SystemCapabilities | null>(null);
  const [bootLoaded, setBootLoaded] = useState(false);

  useEffect(() => {
    fetch('/api/capabilities')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data) setCapabilities(data);
      })
      .catch(() => undefined);

    loadProjectsFromDb()
      .then((list) => {
        setProjects(list);
        const savedId = getActiveProjectId();
        const found = savedId ? list.find((p) => p.id === savedId) : list[0];
        if (found) {
          setActiveProject(found);
        }
      })
      .finally(() => setBootLoaded(true));
  }, []);

  function ensureActiveProject(): RecapProject {
    if (activeProject) return activeProject;
    const fresh = createFreshProject(settings);
    setActiveProject(fresh);
    setActiveProjectId(fresh.id);
    setProjects((prev) => [fresh, ...prev]);
    void saveProjectToDb(fresh);
    return fresh;
  }

  function handleCreateNewProject() {
    const fresh = createFreshProject(settings);
    setActiveProject(fresh);
    setActiveProjectId(fresh.id);
    setProjects((prev) => [fresh, ...prev]);
    void saveProjectToDb(fresh);
    setScreen('import');
  }

  function handleUpdateActiveProject(
    updated: RecapProject,
    usageEvent?: 'analysis' | 'script' | 'render' | { type: 'tts'; chars: number }
  ) {
    setActiveProject(updated);
    setActiveProjectId(updated.id);
    setProjects((prev) => {
      const exists = prev.some((p) => p.id === updated.id);
      const next = exists
        ? prev.map((p) => (p.id === updated.id ? updated : p))
        : [updated, ...prev];
      return [...next].sort((a, b) => b.updatedAt - a.updatedAt);
    });
    void saveProjectToDb(updated);

    if (usageEvent) {
      setUsage((prev) => {
        const next: UsageCounters = { ...prev };
        if (usageEvent === 'analysis') next.analysisCalls += 1;
        else if (usageEvent === 'script') next.scriptCalls += 1;
        else if (usageEvent === 'render') next.rendersCompleted += 1;
        else if (typeof usageEvent === 'object' && usageEvent.type === 'tts') {
          next.ttsCalls += 1;
          next.ttsCharacters += usageEvent.chars;
        }
        saveUsageCounters(next);
        return next;
      });
    }
  }

  function handleOpenProject(proj: RecapProject, targetScreen?: ScreenId) {
    setActiveProject(proj);
    setActiveProjectId(proj.id);
    setScreen(targetScreen || 'import');
  }

  async function handleDeleteProject(proj: RecapProject) {
    await deleteProjectFromDb(proj);
    setProjects((prev) => prev.filter((p) => p.id !== proj.id));
    if (activeProject?.id === proj.id) {
      setActiveProject(null);
      setActiveProjectId(null);
    }
  }

  function handleSaveSettings(next: AppSettings) {
    setSettings(next);
    saveAppSettings(next);
  }

  function handleResetUsage() {
    setUsage(DEFAULT_USAGE);
    saveUsageCounters(DEFAULT_USAGE);
  }

  useEffect(() => {
    if (
      bootLoaded &&
      !activeProject &&
      screen !== 'home' &&
      screen !== 'history' &&
      screen !== 'settings'
    ) {
      ensureActiveProject();
    }
  }, [bootLoaded, activeProject, screen]);

  const workingProject = activeProject;

  return (
    <StudioShell
      currentScreen={screen}
      onNavigate={(nextScreen) => {
        if (
          nextScreen !== 'home' &&
          nextScreen !== 'history' &&
          nextScreen !== 'settings' &&
          !activeProject
        ) {
          ensureActiveProject();
        }
        setScreen(nextScreen);
      }}
      onNewProject={handleCreateNewProject}
      activeProject={activeProject}
      uiLanguage={settings.uiLanguage}
    >
      {!bootLoaded ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading NT Recap Studio...</div>
      ) : (
        <>
          {screen === 'home' && (
            <HomeDashboardScreen
              projects={projects}
              activeProject={activeProject}
              capabilities={capabilities}
              onNewProject={handleCreateNewProject}
              onOpenProject={handleOpenProject}
              onNavigate={setScreen}
            />
          )}

          {screen === 'import' && workingProject && (
            <VideoImportScreen
              project={workingProject}
              onUpdateProject={(u) => handleUpdateActiveProject(u)}
              onProceedToAnalyze={() => setScreen('analyze')}
            />
          )}

          {screen === 'analyze' && workingProject && (
            <VideoAnalysisScreen
              project={workingProject}
              onUpdateProject={(u, ev) => handleUpdateActiveProject(u, ev)}
              onProceedToScript={() => setScreen('script')}
              onGoToImport={() => setScreen('import')}
            />
          )}

          {screen === 'script' && workingProject && (
            <RecapScriptScreen
              project={workingProject}
              onUpdateProject={(u, ev) => handleUpdateActiveProject(u, ev)}
              onProceedToVoiceover={() => setScreen('voiceover')}
              onGoToAnalyze={() => setScreen('analyze')}
            />
          )}

          {screen === 'voiceover' && workingProject && (
            <VoiceoverStudioScreen
              project={workingProject}
              appSettings={settings}
              capabilities={capabilities}
              onUpdateProject={(u, ev) => handleUpdateActiveProject(u, ev)}
              onProceedToSubtitles={() => setScreen('subtitles')}
              onGoToScript={() => setScreen('script')}
              onGoToSettings={() => setScreen('settings')}
            />
          )}

          {screen === 'subtitles' && workingProject && (
            <SubtitleEditorScreen
              project={workingProject}
              onUpdateProject={(u) => handleUpdateActiveProject(u)}
              onProceedToPreview={() => setScreen('preview')}
              onGoToScript={() => setScreen('script')}
            />
          )}

          {screen === 'preview' && workingProject && (
            <VideoPreviewStudioScreen
              project={workingProject}
              onProceedToRender={() => setScreen('render')}
              onGoToVoiceover={() => setScreen('voiceover')}
            />
          )}

          {screen === 'render' && workingProject && (
            <RenderProgressScreen
              project={workingProject}
              onUpdateProject={(u, ev) => handleUpdateActiveProject(u, ev)}
              onProceedToExport={() => setScreen('export')}
              onGoToImport={() => setScreen('import')}
            />
          )}

          {screen === 'export' && workingProject && (
            <ExportDownloadScreen
              project={workingProject}
              onRerender={() => setScreen('render')}
              onGoToRender={() => setScreen('render')}
            />
          )}

          {screen === 'history' && (
            <ProjectHistoryScreen
              projects={projects}
              activeProjectId={activeProject?.id || null}
              onOpenProject={handleOpenProject}
              onDeleteProject={(p) => void handleDeleteProject(p)}
              onNewProject={handleCreateNewProject}
            />
          )}

          {screen === 'settings' && (
            <AppSettingsScreen
              settings={settings}
              usage={usage}
              capabilities={capabilities}
              onSaveSettings={handleSaveSettings}
              onResetUsage={handleResetUsage}
            />
          )}
        </>
      )}
    </StudioShell>
  );
}
