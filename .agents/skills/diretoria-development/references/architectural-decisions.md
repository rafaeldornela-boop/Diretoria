# Decisões Arquiteturais Definitivas (DIRETORIA)

Este documento registra as decisões que não devem ser revertidas sem autorização explícita do usuário.

## ADR-001 — Motor instantâneo como único motor oficial
- **Status**: Definitiva.
- **Data**: Consolidada antes de 2026-12-18 (verificada no repositório atual).
- **Decisão**: `src/engine/matchSimulationEngine.ts` é o único motor oficial de partidas. Resultado, eventos e estatísticas compartilham uma única fonte de verdade (`MatchReport`).
- **Justificativa**: Elimina divergências entre simulação em segundo plano e visualização pós-jogo.

## ADR-002 — Descontinuação definitiva do motor 3D
- **Status**: Definitiva.
- **Data**: Consolidada antes de 2026-12-18.
- **Decisão**: O antigo motor 3D foi removido. Não reconstruir, reintroduzir ou adicionar Three.js como dependência de partidas.
- **Justificativa**: Foco em profundidade de simulação e estabilidade, sem complexidade gráfica desnecessária.

## ADR-003 — Motor determinístico como autoridade sobre resultados
- **Status**: Definitiva.
- **Decisão**: Resultados e decisões esportivas em tempo real são determinísticos e reproduzíveis por seed via `src/engine/matchSeed.ts` (`deriveMatchSeed`, `createMatchRng`).
- **Justificativa**: Garante consistência, depuração previsível e integridade competitiva.

## ADR-004 — Gemini como camada generativa, não como simulador
- **Status**: Definitiva.
- **Decisão**: O Gemini (`@google/genai` via `server/geminiProvider.ts`) é usado para diálogo, interpretação, personalidade e narrativa dos personagens. Toda alteração de estado passa por `AIActionGateway`, `AIStateGuard` e `AIStateTransaction`.
- **Justificativa**: Mantém personagens vivos e capazes de discordar sem comprometer as regras determinísticas.

## ADR-005 — Escopo pessoal e single-player
- **Status**: Definitiva.
- **Decisão**: O DIRETORIA é um simulador pessoal para um único jogador, não um SaaS comercial.
- **Justificativa**: Evita overengineering (autenticação complexa, escala multiusuário, infraestrutura pesada).

## ADR-006 — Preservação de sistemas existentes e compatibilidade de saves
- **Status**: Definitiva.
- **Decisão**: Reutilizar motores existentes (incluindo `tacticsEngine.ts`) e manter compatibilidade com saves/migrações anteriores.
- **Justificativa**: Evita retrabalho e perda de progresso em saves já criados.

## ADR-007 — Desenvolvimento incremental e validação por etapas
- **Status**: Definitiva.
- **Decisão**: Trabalhar em etapas pequenas, delimitadas e validadas (`tsc --noEmit`, `vite build`, testes relevantes), sem misturar grandes funcionalidades.
- **Justificativa**: Reduz regressões, facilita revisão e economiza tokens.

## ADR-008 — Núcleo de Decisão do Treinador integrado ao motor oficial
- **Status**: Ativa / em evolução controlada.
- **Decisão**: Os módulos `src/types/coachDecision.ts`, `src/engine/coachDecisionInfrastructure.ts` e `src/engine/coachDecisionEngine.ts` devem se integrar ao fluxo oficial determinístico, sem criar um segundo motor de partidas.
- **Justificativa**: Permite decisões táticas coerentes com competências e personalidade do treinador sob a mesma seed e fonte de verdade.
