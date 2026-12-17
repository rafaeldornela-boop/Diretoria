import React, { useCallback, useEffect, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Cpu, RefreshCw, ShieldCheck, XCircle } from 'lucide-react';
import { fetchAIHealth, testGeminiConnection } from '../ai/aiClient';
import type { AIHealthResponse } from '../ai/types';

export const AIDiagnosticsPanel: React.FC = () => {
  const [health, setHealth] = useState<AIHealthResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [probeStatus, setProbeStatus] = useState<string | null>(null);
  const [probing, setProbing] = useState(false);

  const loadHealth = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchAIHealth();
      setHealth(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao consultar diagnóstico de IA.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleTestConnection = async () => {
    setProbing(true);
    setProbeStatus(null);
    try {
      const result = await testGeminiConnection();
      if (result.ok) {
        setProbeStatus(`Conexão OK (${result.model}): ${result.data.summary}`);
      } else {
        setProbeStatus(`Falha (${result.error.code}): ${result.error.message}`);
      }
      await loadHealth();
    } catch (err) {
      setProbeStatus(err instanceof Error ? err.message : 'Erro ao testar conexão.');
    } finally {
      setProbing(false);
    }
  };

  return (
    <div className="rounded-xl border border-slate-700/80 bg-slate-900/90 p-4 text-slate-100 shadow-lg space-y-4">
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-5 w-5 text-emerald-400" />
          <div>
            <h3 className="text-sm font-semibold tracking-wide text-slate-100">
              Diagnóstico da Infraestrutura de IA
            </h3>
            <p className="text-xs text-slate-400">
              Monitoramento seguro (sem exposição de chaves ou dados pessoais)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadHealth()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </button>
          <button
            type="button"
            onClick={() => void handleTestConnection()}
            disabled={probing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            <Activity className="h-3.5 w-3.5" />
            {probing ? 'Testando...' : 'Testar Conexão'}
          </button>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-950/40 p-2.5 text-xs text-red-200">
          <XCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {probeStatus && (
        <div className="rounded-lg border border-slate-700 bg-slate-800/80 p-2.5 text-xs text-slate-200">
          {probeStatus}
        </div>
      )}

      {health && (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Estado Gemini</span>
              <span className="inline-flex items-center gap-1 font-medium">
                {health.configured ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Configurado ({health.status})</span>
                  </>
                ) : (
                  <>
                    <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    <span className="text-amber-300">Não configurado</span>
                  </>
                )}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Modelo Ativo</span>
              <span className="font-mono text-slate-200">{health.defaultModel}</span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Chamadas Hoje</span>
              <span className="font-mono text-slate-200">
                {health.usage.requestsToday} / {health.usage.limits.maxRequestsPerDay}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Tokens Hoje</span>
              <span className="font-mono text-slate-200">
                {health.usage.tokensToday.toLocaleString('pt-BR')} /{' '}
                {health.usage.limits.maxTokensPerDay.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Sessões Ativas / Concorrência</span>
              <span className="font-mono text-slate-200">
                {health.usage.activeSessionsCount ?? 0} sessões · {health.usage.activeRequests ?? 0}/
                {health.usage.limits.maxConcurrentRequests ?? 4} em voo
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-slate-300">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>Módulos & Segurança</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {health.modules &&
                Object.entries(health.modules).map(([name, active]) => (
                  <span
                    key={name}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      active
                        ? 'bg-emerald-950/70 text-emerald-300 border border-emerald-800/60'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {name}
                  </span>
                ))}
            </div>
            <div className="text-[11px] text-slate-400">
              Falhas hoje: {health.usage.failedRequestsToday ?? 0} · Retentativas:{' '}
              {health.usage.retriesToday ?? 0}
            </div>
            {health.usage.recentFailures && health.usage.recentFailures.length > 0 && (
              <div className="max-h-20 overflow-y-auto rounded bg-slate-900/90 p-1.5 text-[11px] text-amber-200">
                {health.usage.recentFailures.slice(0, 3).map((f, idx) => (
                  <div key={`${f.timestamp}-${idx}`} className="truncate">
                    {f.code} (HTTP {f.statusCode}) — {f.taskKind ?? 'geral'}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
