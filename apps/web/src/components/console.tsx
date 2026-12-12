'use client';
import {
  INCIDENT_NOTES_CLEARED_EVENT,
  browserNotesStorage,
  clearIncidentNotes,
} from '@/lib/workspace-notes';
import type { RecordedSourceControls } from './recorded-incident-workspace';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowUpRight,
  BookOpen,
  Box,
  Cable,
  ChevronRight,
  FileClock,
  FlaskConical,
  LayoutDashboard,
  Menu,
  Network,
  Radio,
  ScanLine,
  ShieldCheck,
  Workflow,
  X,
} from 'lucide-react';
import { api, sessionId, streamInvestigation } from '@/lib/api';
import { readStorage, removeStorage, writeStorage } from '@/lib/storage';
import type {
  Evaluation,
  Evidence,
  Incident,
  Investigation,
  InvestigationMode,
  MetricSeries,
  Overview,
  Scenario,
  Topology,
} from '@/lib/types';
import { EvidenceDrawer } from './evidence-drawer';
import { Badge, Panel, Spinner } from './primitives';
import { ServiceMap } from './service-map';
import { OverviewView } from '@/views/overview';
import { IncidentView, ScenarioControls } from '@/views/incidents';
import { ObservabilityView } from '@/views/observability';
import { EvaluationsView } from '@/views/evaluations';
import { AboutView, ArchitectureView, DISCLAIMER, LibraryView, SAFETY } from '@/views/reference';

const navigation = [
  { id: 'overview', href: '/', label: 'Overview', icon: LayoutDashboard },
  { id: 'live-operations', href: '/live-operations', label: 'Live Operations', icon: Activity },
  { id: 'incidents', href: '/incidents', label: 'Incidents', icon: Radio },
  { id: 'investigator', href: '/investigator', label: 'AI Investigator', icon: ScanLine },
  { id: 'observability', href: '/observability', label: 'Observability', icon: GaugeIcon },
  { id: 'service-map', href: '/service-map', label: 'Service Map', icon: Network },
  { id: 'runbooks', href: '/runbooks', label: 'Runbooks', icon: BookOpen },
  { id: 'history', href: '/history', label: 'Incident History', icon: FileClock },
  { id: 'evaluations', href: '/evaluations', label: 'Evaluations', icon: FlaskConical },
  { id: 'architecture', href: '/architecture', label: 'Architecture', icon: Workflow },
  { id: 'about', href: '/about', label: 'About', icon: ShieldCheck },
];
function GaugeIcon(props: React.ComponentProps<typeof Activity>) {
  return <Cable {...props} />;
}
const copy: Record<string, [string, string]> = {
  overview: ['Overview', 'A connected view of your synthetic trading environment.'],
  'live-operations': [
    'Live operations',
    'Follow the signal as persisted telemetry changes with the simulated clock.',
  ],
  incidents: [
    'Incident workspace',
    'Inspect impact, correlate observations, and establish a supported failure domain.',
  ],
  investigator: [
    'AI investigator',
    'A transparent diagnostic workflow with inspectable evidence at every step.',
  ],
  observability: [
    'Observability',
    'Query service metrics, sanitized logs, stream state, and recent changes.',
  ],
  'service-map': [
    'Service dependency map',
    'Follow the electronic trading path and its downstream dependencies.',
  ],
  runbooks: [
    'Operational runbooks',
    'Safe diagnostic guidance for synthetic trading-support scenarios.',
  ],
  history: [
    'Historical incidents',
    'Retrieve comparable symptoms and inspect why a prior incident matches.',
  ],
  evaluations: [
    'Evaluation laboratory',
    'Real generated measurements. Explicit providers. Bounded claims.',
  ],
  architecture: [
    'System architecture',
    'The components and boundaries behind an evidence-grounded diagnostic platform.',
  ],
  about: [
    'About CreditOps AI',
    'An independent demonstration of production support, SRE, and AI engineering.',
  ],
};

export function Console({ view = 'overview', incidentId }: { view?: string; incidentId?: string }) {
  const router = useRouter();
  const [overview, setOverview] = useState<Overview | null>(null);
  const [scenarios, setScenarios] = useState<Scenario[]>([]);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedScenario, setSelectedScenario] = useState('kafka-pricing-lag');
  const [selectedId, setSelectedId] = useState(incidentId ?? '');
  const [topology, setTopology] = useState<Topology | null>(null);
  const [metrics, setMetrics] = useState<MetricSeries[]>([]);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [library, setLibrary] = useState<Evidence[]>([]);
  const [investigation, setInvestigation] = useState<Investigation | null>(null);
  const [investigating, setInvestigating] = useState(false);
  const [restoringIncidentId, setRestoringIncidentId] = useState<string | null>(null);
  const [investigationMode, setInvestigationMode] = useState<InvestigationMode>('REPLAY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [personalCleanupFailures, setPersonalCleanupFailures] = useState<
    Array<{ sessionId: string; incidentId: string }>
  >([]);
  const [connected, setConnected] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [workspaceSessionId, setWorkspaceSessionId] = useState<string | null>(null);
  const [sourceControls, setSourceControls] = useState<RecordedSourceControls | null>(null);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [evidence, setEvidence] = useState<Evidence | null>(null);
  const [evidenceError, setEvidenceError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const refreshRef = useRef<{ controller: AbortController; promise: Promise<void> } | null>(null);
  const investigationGenerationRef = useRef(0);
  const selectionGenerationRef = useRef(0);
  const scenarioOperationRef = useRef(false);
  const navRef = useRef<HTMLElement | null>(null);
  const evidenceRequestRef = useRef(0);
  const active = selectedId
    ? (incidents.find((item) => item.id === selectedId) ?? null)
    : (incidents.find((item) => item.scenario === selectedScenario) ?? null);
  const activeId = active?.id;
  const showcaseProfile = Boolean(evaluation?.selected_recordings?.length);

  useEffect(() => {
    const timer = setTimeout(() => setWorkspaceSessionId(sessionId()), 0);
    return () => clearTimeout(timer);
  }, []);

  const cancelRefresh = useCallback(() => {
    refreshRef.current?.controller.abort();
    refreshRef.current = null;
  }, []);

  const refresh = useCallback(() => {
    if (refreshRef.current) return refreshRef.current.promise;
    const controller = new AbortController();
    const current = () =>
      refreshRef.current?.controller === controller && !controller.signal.aborted;
    const promise = (async () => {
      try {
        const [nextOverview, nextIncidents, nextTopology] = await Promise.all([
          api<Overview>('/overview', { signal: controller.signal }),
          api<Incident[]>('/incidents', { signal: controller.signal }),
          api<Topology>('/services/topology', { signal: controller.signal }),
        ]);
        if (!current()) return;
        setOverview(nextOverview);
        setIncidents(nextIncidents);
        setTopology(nextTopology);
        setConnected(true);
        const id = activeId ?? nextIncidents.find((item) => item.scenario === selectedScenario)?.id;
        const nextMetrics = await api<MetricSeries[]>(
          `/metrics/query${id ? `?incident_id=${encodeURIComponent(id)}` : ''}`,
          { signal: controller.signal },
        );
        if (current()) setMetrics(nextMetrics);
      } catch (cause) {
        if (current()) {
          setConnected(false);
          setError(cause instanceof Error ? cause.message : 'Diagnostic API connection failed');
          // Promise.all can fail before sibling reads settle; cancel the owned batch.
          controller.abort();
        }
      } finally {
        if (refreshRef.current?.controller === controller) refreshRef.current = null;
      }
    })();
    refreshRef.current = { controller, promise };
    return promise;
  }, [activeId, selectedScenario]);

  const monitorInvestigation = useCallback(
    async (
      value: Investigation,
      controller: AbortController,
      generation: number,
      expectedIncidentId: string,
    ) => {
      const current = () =>
        generation === investigationGenerationRef.current && !controller.signal.aborted;
      if (!current()) return;
      if (value.incident_id !== expectedIncidentId)
        throw new Error('Investigation returned an unexpected incident reference');
      setInvestigation(value);
      setInvestigationMode(value.mode === 'MCP_DEMO' ? 'MCP_DEMO' : 'REPLAY');
      if (!['running', 'pending', 'queued'].includes(value.status)) {
        setInvestigating(false);
        return;
      }
      setInvestigating(true);
      try {
        await streamInvestigation(
          value.id,
          (step) => {
            if (current())
              setInvestigation((previous) =>
                previous?.id === value.id
                  ? {
                      ...previous,
                      steps: [...previous.steps.filter((item) => item.id !== step.id), step],
                    }
                  : previous,
              );
          },
          (completed) => {
            if (!current()) return;
            if (completed.incident_id !== value.incident_id)
              throw new Error('Investigation returned an unexpected incident reference');
            setInvestigation(completed);
            void refresh();
          },
          controller.signal,
        );
      } catch (cause) {
        if (current())
          setError(
            cause instanceof Error ? cause.message : 'Investigation stream unavailable. Retry.',
          );
      } finally {
        if (current()) setInvestigating(false);
      }
    },
    [refresh],
  );

  const stopInvestigation = useCallback((preserveResult = false) => {
    investigationGenerationRef.current += 1;
    abortRef.current?.abort();
    setInvestigating(false);
    setRestoringIncidentId(null);
    if (!preserveResult) setInvestigation(null);
    evidenceRequestRef.current += 1;
    setEvidenceId(null);
    setSourceControls(null);
  }, []);

  useEffect(() => {
    if (incidentId) return;
    const restore = setTimeout(() => {
      const savedScenario = readStorage('creditops-selected-scenario:v1');
      if (
        savedScenario &&
        ['kafka-pricing-lag', 'fix-connectivity', 'db-pool-exhaustion'].includes(savedScenario)
      )
        setSelectedScenario(savedScenario);
    }, 0);
    return () => clearTimeout(restore);
  }, [incidentId]);
  useEffect(() => {
    if (!incidentId || selectionGenerationRef.current !== 0) return;
    const linked = incidents.find((item) => item.id === incidentId);
    if (!linked) return;
    const update = setTimeout(() => {
      if (selectionGenerationRef.current === 0) setSelectedScenario(linked.scenario);
    }, 0);
    return () => clearTimeout(update);
  }, [incidentId, incidents]);
  useEffect(() => {
    const initial = setTimeout(() => {
      void refresh();
    }, 0);
    const interval = setInterval(() => {
      void refresh();
    }, 2000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      cancelRefresh();
    };
  }, [refresh, cancelRefresh]);
  useEffect(() => {
    let stopped = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      try {
        const [nextScenarios, nextEvaluation] = await Promise.all([
          api<Scenario[]>('/scenarios'),
          api<Evaluation>('/evaluations/latest'),
        ]);
        if (!stopped) {
          setScenarios(nextScenarios);
          setEvaluation(nextEvaluation);
          setError(null);
        }
      } catch (cause) {
        if (!stopped) {
          setError(cause instanceof Error ? cause.message : 'Initial data unavailable');
          retry = setTimeout(() => {
            void load();
          }, 2000);
        }
      }
    };
    void load();
    return () => {
      stopped = true;
      if (retry) clearTimeout(retry);
    };
  }, []);
  useEffect(() => {
    if (view !== 'runbooks' && view !== 'history') return;
    void api<Evidence[]>(view === 'runbooks' ? '/runbooks' : '/history')
      .then(setLibrary)
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : 'Library unavailable');
      });
  }, [view]);
  useEffect(
    () => () => {
      selectionGenerationRef.current += 1;
      abortRef.current?.abort();
    },
    [],
  );
  useEffect(() => {
    if (!activeId) return;
    const saved = readStorage(`creditops-investigation:v1:${activeId}`);
    if (!saved) return;
    const controller = new AbortController();
    const generation = ++investigationGenerationRef.current;
    abortRef.current?.abort();
    abortRef.current = controller;
    // The existing request generation owns this pending state as well as its result.
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted && generation === investigationGenerationRef.current)
        setRestoringIncidentId(activeId);
    });
    void api<Investigation>(`/investigations/${encodeURIComponent(saved)}`, {
      signal: controller.signal,
    })
      .then((value) => monitorInvestigation(value, controller, generation, activeId))
      .catch((cause) => {
        if (!controller.signal.aborted && generation === investigationGenerationRef.current) {
          removeStorage(`creditops-investigation:v1:${activeId}`);
          setError(
            cause instanceof Error
              ? cause.message
              : 'The saved investigation could not be restored. Open the recording again.',
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted && generation === investigationGenerationRef.current)
          setRestoringIncidentId(null);
      });
    return () => {
      controller.abort();
    };
  }, [activeId, monitorInvestigation]);
  useEffect(() => {
    if (!mobileNav) return;
    const prior = document.activeElement as HTMLElement | null;
    navRef.current?.querySelector<HTMLElement>('.sidebar-close')?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileNav(false);
      if (event.key !== 'Tab') return;
      const items = navRef.current?.querySelectorAll<HTMLElement>('a, button');
      if (!items?.length) return;
      const first = items[0],
        last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', handler);
    const original = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = original;
      prior?.focus();
    };
  }, [mobileNav]);

  const onEvidence = useCallback(
    (id: string) => {
      const request = ++evidenceRequestRef.current;
      setEvidenceId(id);
      setEvidenceError(null);
      const persisted =
        investigation && investigation.incident_id === activeId
          ? investigation.evidence.find((item) => item.id === id)
          : undefined;
      setEvidence(persisted ?? null);
      if (persisted) return;
      if (
        ['incidents', 'investigator', 'live-operations'].includes(view) &&
        investigation &&
        investigation.incident_id === activeId &&
        investigation.mode === 'REPLAY'
      ) {
        setEvidenceError(
          'This evidence ID was not returned in the recorded snapshot. Current session evidence is not substituted.',
        );
        return;
      }
      void api<Evidence>(`/evidence/${encodeURIComponent(id)}`)
        .then((value) => {
          if (request === evidenceRequestRef.current) setEvidence(value);
        })
        .catch((cause) => {
          if (request === evidenceRequestRef.current)
            setEvidenceError(cause instanceof Error ? cause.message : 'Evidence not found');
        });
    },
    [investigation, activeId, view],
  );
  const closeEvidence = useCallback(() => setEvidenceId(null), []);
  const chooseIncident = (item: Incident) => {
    if (scenarioOperationRef.current || active?.id === item.id) return;
    selectionGenerationRef.current += 1;
    setError(null);
    stopInvestigation();
    setSelectedId(item.id);
    setSelectedScenario(item.scenario);
    writeStorage('creditops-selected-scenario:v1', item.scenario);
  };
  const chooseScenario = (value: string) => {
    if (scenarioOperationRef.current) return;
    const matchingId = incidents.find((item) => item.scenario === value)?.id ?? '';
    if (value === selectedScenario && (active?.id === matchingId || (!selectedId && !matchingId)))
      return;
    selectionGenerationRef.current += 1;
    setError(null);
    stopInvestigation();
    setSelectedScenario(value);
    writeStorage('creditops-selected-scenario:v1', value);
    setSelectedId(matchingId);
  };
  const run = async () => {
    if (scenarioOperationRef.current) return;
    scenarioOperationRef.current = true;
    const generation = ++selectionGenerationRef.current;
    const scenario = selectedScenario;
    setBusy(true);
    setError(null);
    stopInvestigation();
    try {
      const created = await api<Incident>(`/demo/scenarios/${scenario}/run`, {
        method: 'POST',
      });
      // The completed mutation invalidates any reads begun before it committed.
      cancelRefresh();
      setIncidents((previous) => [...previous.filter((item) => item.id !== created.id), created]);
      if (generation !== selectionGenerationRef.current) return;
      stopInvestigation();
      setSelectedId(created.id);
      setSelectedScenario(created.scenario);
      await refresh();
      if (generation === selectionGenerationRef.current && showcaseProfile) {
        const recorded = await api<Investigation>('/investigations', {
          method: 'POST',
          body: JSON.stringify({ incident_id: created.id, mode: 'REPLAY' }),
        });
        if (generation !== selectionGenerationRef.current) return;
        writeStorage(`creditops-investigation:v1:${created.id}`, recorded.id);
        writeStorage('creditops-selected-scenario:v1', created.scenario);
        setInvestigationMode('REPLAY');
        const controller = new AbortController();
        abortRef.current?.abort();
        abortRef.current = controller;
        const playbackGeneration = ++investigationGenerationRef.current;
        if (view === 'overview') router.push('/incidents');
        await monitorInvestigation(recorded, controller, playbackGeneration, created.id);
      } else if (generation === selectionGenerationRef.current && view === 'overview')
        router.push('/incidents');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Scenario failed to start');
    } finally {
      scenarioOperationRef.current = false;
      setBusy(false);
    }
  };
  const cleanPersonalScope = (scope: { sessionId: string; incidentId: string }) => {
    const cleared = clearIncidentNotes(browserNotesStorage(), scope.sessionId, scope.incidentId);
    setPersonalCleanupFailures((previous) => {
      const otherScopes = previous.filter(
        (item) => item.sessionId !== scope.sessionId || item.incidentId !== scope.incidentId,
      );
      return cleared ? otherScopes : [...otherScopes, scope];
    });
    if (cleared)
      window.dispatchEvent(new CustomEvent(INCIDENT_NOTES_CLEARED_EVENT, { detail: scope }));
  };
  const reset = async () => {
    if (scenarioOperationRef.current) return;
    scenarioOperationRef.current = true;
    const generation = ++selectionGenerationRef.current;
    const scenario = selectedScenario;
    const resetting = incidents.find((item) => item.scenario === scenario);
    const resetSession = sessionId();
    setBusy(true);
    setError(null);
    // Keep the matching displayed result and personal state until reset succeeds.
    stopInvestigation(
      Boolean(investigation && resetting && investigation.incident_id === resetting.id),
    );
    try {
      await api(`/demo/scenarios/${scenario}/reset`, { method: 'POST' });
      cancelRefresh();
      if (resetting) cleanPersonalScope({ sessionId: resetSession, incidentId: resetting.id });
      if (resetting) removeStorage(`creditops-investigation:v1:${resetting.id}`);
      setIncidents((previous) => previous.filter((item) => item.scenario !== scenario));
      if (generation !== selectionGenerationRef.current) return;
      setSelectedId('');
      setInvestigation(null);
      setMetrics([]);
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Scenario reset failed');
    } finally {
      scenarioOperationRef.current = false;
      setBusy(false);
    }
  };
  const investigate = async () => {
    if (!active || scenarioOperationRef.current) return;
    stopInvestigation();
    const controller = new AbortController();
    const generation = ++investigationGenerationRef.current;
    const current = () =>
      generation === investigationGenerationRef.current && !controller.signal.aborted;
    abortRef.current = controller;
    setInvestigating(true);
    setError(null);
    setInvestigation(null);
    try {
      const created = await api<Investigation>('/investigations', {
        method: 'POST',
        body: JSON.stringify({ incident_id: active.id, mode: investigationMode }),
        signal: controller.signal,
      });
      if (!current()) return;
      writeStorage(`creditops-investigation:v1:${active.id}`, created.id);
      await monitorInvestigation(created, controller, generation, active.id);
    } catch (cause) {
      if (current())
        setError(cause instanceof Error ? cause.message : 'Investigation failed. Try again.');
    } finally {
      if (current()) setInvestigating(false);
    }
  };

  const page = copy[view] ?? copy.overview;
  const controls = {
    scenarios,
    selectedScenario,
    onScenario: chooseScenario,
    onRun: () => void run(),
    onReset: () => void reset(),
    busy: busy || investigating || !evaluation,
    running: busy,
    hasIncident: incidents.some((item) => item.scenario === selectedScenario),
    showcaseProfile,
    loadingProfile: !evaluation,
  };
  const receiveSourceControls = useCallback(
    (controls: RecordedSourceControls | null) => {
      setSourceControls(
        controls?.investigationId === investigation?.id &&
          controls?.incidentId === activeId &&
          controls?.sourceId === evidenceId
          ? controls
          : null,
      );
    },
    [investigation?.id, activeId, evidenceId],
  );
  const incidentProps = {
    workspaceSessionId,
    onSourceControls: receiveSourceControls,
    selectedScenarioMetadata: scenarios.find(
      (item) => item.id === selectedScenario && (!selectedId || item.incident_id === selectedId),
    ),
    selectedScenarioTitle:
      selectedId && !active
        ? `Requested incident ${selectedId}`
        : (scenarios.find((item) => item.id === selectedScenario)?.title ?? 'Selected scenario'),
    restoringRecording: restoringIncidentId === activeId,
    loadingProfile: !evaluation,
    incident: active,
    incidents,
    metrics,
    topology,
    investigation,
    investigating,
    investigationMode,
    onInvestigationMode: setInvestigationMode,
    running: busy,
    onInvestigate: () => void investigate(),
    onEvidence,
    onIncident: chooseIncident,
    showcaseProfile,
  };

  return (
    <div className="console-shell">
      <a className="skip-link" href="#main">
        Skip to main content
      </a>
      {mobileNav && (
        <button
          className="nav-backdrop"
          aria-label="Dismiss navigation"
          onClick={() => setMobileNav(false)}
        />
      )}
      <aside
        ref={navRef}
        role={mobileNav ? 'dialog' : undefined}
        aria-modal={mobileNav ? true : undefined}
        id="primary-navigation"
        className={`sidebar ${mobileNav ? 'sidebar-open' : ''}`}
        aria-label="Main navigation"
      >
        <button
          className="icon-button sidebar-close"
          aria-label="Close navigation"
          onClick={() => setMobileNav(false)}
        >
          <X size={17} />
        </button>
        <Link href="/" className="brand">
          <span className="brand-icon">
            <Box size={22} strokeWidth={1.8} />
          </span>
          <div>
            <strong>
              CreditOps<span> AI</span>
            </strong>
            <small>INCIDENT INTELLIGENCE</small>
          </div>
        </Link>
        <div className="sidebar-environment">
          <span className="live-dot" />
          <span>Synthetic environment</span>
          <span className="mono">DEMO</span>
        </div>
        <span className="nav-label">OPERATIONS CONSOLE</span>
        <nav>
          {navigation.map(({ id, href, label, icon: Icon }, index) => (
            <div className="nav-item" key={id}>
              {index === 4 && <span className="nav-label nav-group">Evidence & knowledge</span>}
              {index === 8 && <span className="nav-label nav-group">Project & assurance</span>}
              <Link
                href={href}
                className={`nav-link ${view === id ? 'nav-active' : ''}`}
                aria-current={view === id ? 'page' : undefined}
                onClick={() => setMobileNav(false)}
              >
                <Icon size={17} strokeWidth={1.7} />
                <span>{label}</span>
                {id === 'incidents' && incidents.length > 0 && (
                  <span className="nav-count">{incidents.length}</span>
                )}
              </Link>
            </div>
          ))}
        </nav>
        <div className="sidebar-foot">
          <ShieldCheck size={18} />
          <strong>Diagnostic access only</strong>
          <p>Human engineers retain operational authority.</p>
          <div>
            <span className="status-dot" /> Synthetic / session scoped
          </div>
        </div>
      </aside>
      <div className="main-shell">
        <header className="topbar">
          <div>
            <button
              className="icon-button mobile-menu"
              aria-label="Open navigation"
              aria-expanded={mobileNav}
              aria-controls="primary-navigation"
              onClick={() => setMobileNav(true)}
            >
              <Menu size={20} />
            </button>
            <span className="breadcrumb">
              Operations <ChevronRight size={13} />
              <strong>{page[0]}</strong>
            </span>
          </div>
          <div className="topbar-right">
            <Badge tone={connected ? 'teal' : 'amber'}>
              {connected ? 'API connected' : 'Connecting to API'}
            </Badge>
            <span className="topbar-demo">SYNTHETIC DATA</span>
            <span className="operator-avatar" role="img" aria-label="Demo operator">
              OP
            </span>
          </div>
        </header>
        <main id="main">
          <div className="page-header">
            <div>
              <span className="eyebrow">CREDITOPS AI / {view.replaceAll('-', ' ')}</span>
              <h1>{page[0]}</h1>
              <p>{page[1]}</p>
            </div>
            <div className="page-context">
              <span className="live-dot" />
              <span>
                {overview?.telemetry_mode
                  ? overview.telemetry_mode.replaceAll('_', ' ')
                  : 'Persisted demo telemetry'}
              </span>
            </div>
          </div>
          {personalCleanupFailures.map((scope) => (
            <div
              className="error-banner personal-cleanup-failure"
              role="alert"
              data-testid="personal-cleanup-failure"
              key={JSON.stringify([scope.sessionId, scope.incidentId])}
            >
              <div>
                <strong>Scenario reset succeeded; personal cleanup could not finish.</strong>
                <p>
                  This tab could not clear notes and pins for {scope.incidentId} in the captured
                  session. Stored notes and pins may remain and reappear when the recording is
                  reopened.
                </p>
              </div>
              <button className="button secondary" onClick={() => cleanPersonalScope(scope)}>
                Retry personal cleanup for {scope.incidentId}
              </button>
            </div>
          ))}
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button
                className="icon-button"
                aria-label="Dismiss error"
                onClick={() => setError(null)}
              >
                <X size={16} />
              </button>
              <button
                className="text-button"
                onClick={() => {
                  setError(null);
                  void refresh();
                }}
              >
                Retry
              </button>
            </div>
          )}
          {view === 'overview' && (
            <OverviewView
              overview={overview}
              scenarios={scenarios}
              selectedScenario={selectedScenario}
              onScenario={chooseScenario}
              onRun={() => void run()}
              busy={busy || investigating}
              metrics={metrics}
              topology={topology}
              onEvidence={onEvidence}
              onIncident={(item) => {
                if (scenarioOperationRef.current) return;
                chooseIncident(item);
                router.push('/incidents');
              }}
              evaluation={evaluation}
            />
          )}
          {['incidents', 'investigator', 'live-operations'].includes(view) && (
            <>
              <ScenarioControls {...controls} />
              <IncidentView {...incidentProps} onlyInvestigator={view === 'investigator'} />
            </>
          )}
          {view === 'observability' && (
            <ObservabilityView
              incident={active}
              incidents={incidents}
              onIncident={chooseIncident}
              selectionDisabled={busy}
              metrics={metrics}
              onEvidence={onEvidence}
            />
          )}
          {view === 'service-map' && (
            <Panel
              title="Electronic credit trading topology"
              eyebrow="10 synthetic services / directed dependencies"
            >
              <ServiceMap topology={topology} incident={active} />
            </Panel>
          )}
          {(view === 'runbooks' || view === 'history') && (
            <LibraryView items={library} onEvidence={onEvidence} history={view === 'history'} />
          )}
          {view === 'evaluations' && <EvaluationsView evaluation={evaluation} />}
          {view === 'architecture' && <ArchitectureView />}
          {view === 'about' && <AboutView />}
          {!overview && !error && (
            <div className="loading-row">
              <Spinner /> Connecting to the diagnostic API…
            </div>
          )}
          <footer className="console-footer">
            <div>
              <ShieldCheck size={16} />
              <span>{DISCLAIMER}</span>
            </div>
            <p>{SAFETY}</p>
            <span className="footer-meta">
              CREDITOPS AI <span>INDEPENDENT PORTFOLIO</span>
              <Link href="/architecture">
                Inspect architecture <ArrowUpRight size={12} />
              </Link>
            </span>
          </footer>
        </main>
      </div>
      {evidenceId && (
        <EvidenceDrawer
          id={evidenceId}
          evidence={evidence}
          error={evidenceError}
          onClose={closeEvidence}
          recordedControls={
            sourceControls?.investigationId === investigation?.id &&
            sourceControls?.incidentId === activeId &&
            sourceControls?.sourceId === evidenceId
              ? sourceControls
              : undefined
          }
        />
      )}
    </div>
  );
}
