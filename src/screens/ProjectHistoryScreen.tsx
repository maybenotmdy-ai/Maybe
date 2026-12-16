import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Film,
  FolderOpen,
  Play,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { ProjectStatus, RecapProject, ScreenId } from '../types.ts';
import { formatBytes, formatTime } from '../utils/timelineSync.ts';

interface ProjectHistoryScreenProps {
  projects: RecapProject[];
  activeProjectId: string | null;
  onOpenProject: (project: RecapProject, targetScreen?: ScreenId) => void;
  onDeleteProject: (project: RecapProject) => void;
  onNewProject: () => void;
}

function getResumeScreen(project: RecapProject): ScreenId {
  if (project.renderOutput) return 'export';
  if (project.subtitles.length > 0) return 'preview';
  if (project.segments.some((s) => s.audioId)) return 'subtitles';
  if (project.segments.length > 0) return 'voiceover';
  if (project.analysis) return 'script';
  if (project.video) return 'analyze';
  return 'import';
}

export const ProjectHistoryScreen: React.FC<ProjectHistoryScreenProps> = ({
  projects,
  activeProjectId,
  onOpenProject,
  onDeleteProject,
  onNewProject,
}) => {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProjectStatus>('all');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const filtered = useMemo(() => {
    return projects.filter((p) => {
      const matchesStatus = statusFilter === 'all' || p.status === statusFilter;
      const matchesQuery =
        !query.trim() ||
        p.name.toLowerCase().includes(query.toLowerCase()) ||
        (p.video?.fileName || '').toLowerCase().includes(query.toLowerCase());
      return matchesStatus && matchesQuery;
    });
  }, [projects, query, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900">Project History</h1>
          <p className="text-sm text-slate-600 myanmar-text mt-1">
            စက်ထဲတွင် သိမ်းဆည်းထားသော Project များကို ပြန်လည်ဖွင့်လှစ်ခြင်း၊ Preview ကြည့်ခြင်းနှင့် စီမံခန့်ခွဲခြင်း ပြုလုပ်နိုင်ပါသည်။
          </p>
        </div>

        <button
          type="button"
          onClick={onNewProject}
          className="inline-flex items-center gap-2 px-5 py-3 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>New Recap Project</span>
        </button>
      </div>

      {/* Search & Status Filter */}
      <div className="bg-white border border-slate-200 rounded-2xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Project အမည် သို့မဟုတ် Video ဖိုင်အမည် ရှာရန်..."
            className="w-full pl-10 pr-4 py-2.5 min-h-[42px] rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-blue-500 focus:outline-none text-sm"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
          {(['all', 'imported', 'analyzed', 'scripted', 'voiced', 'rendered'] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 min-h-[44px] rounded-lg text-xs font-semibold capitalize whitespace-nowrap shrink-0 cursor-pointer ${
                statusFilter === st ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center mx-auto">
            <FolderOpen className="w-6 h-6" />
          </div>
          <p className="text-sm font-semibold text-slate-900 myanmar-text">
            {projects.length === 0
              ? 'သိမ်းဆည်းထားသော Project မရှိသေးပါ'
              : 'ရှာဖွေမှုနှင့် ကိုက်ညီသော Project မတွေ့ပါ'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((proj) => {
            const isActive = proj.id === activeProjectId;
            const resumeTarget = getResumeScreen(proj);

            return (
              <div
                key={proj.id}
                className={`bg-white border rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                  isActive ? 'border-blue-500' : 'border-slate-200'
                }`}
              >
                <div className="flex items-center gap-4 min-w-0">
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

                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <h2 className="text-sm sm:text-base font-semibold text-slate-900 truncate">
                        {proj.name}
                      </h2>
                      {proj.renderOutput && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <span className="capitalize font-medium text-blue-700">{proj.status}</span>
                      <span aria-hidden="true">·</span>
                      <span>Created {new Date(proj.createdAt).toLocaleDateString()}</span>
                      {proj.video && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{formatTime(proj.video.durationSec)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(proj.video.fileSize)}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {proj.renderOutput && (
                    <button
                      type="button"
                      onClick={() => onOpenProject(proj, 'export')}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>View MP4</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onOpenProject(proj, resumeTarget)}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    <span>Resume</span>
                  </button>

                  {confirmDeleteId === proj.id ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          onDeleteProject(proj);
                        }}
                        className="px-3 py-2 min-h-[40px] rounded-xl bg-red-600 text-white text-xs font-semibold cursor-pointer"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-3 py-2 min-h-[40px] rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label="Delete project"
                      onClick={() => setConfirmDeleteId(proj.id)}
                      className="w-10 h-10 rounded-xl border border-slate-200 hover:border-red-300 hover:bg-red-50 text-slate-500 hover:text-red-600 flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
