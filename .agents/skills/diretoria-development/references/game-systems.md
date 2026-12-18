# Sistemas do Jogo (Mapa de Referência)

Lista verificada dos principais módulos presentes em `src/` e `server/`. Não invente módulos fora do repositório; consulte o arquivo antes de depender de uma assinatura específica.

## Simulação e Futebol
- `src/engine/matchSimulationEngine.ts` — Único motor oficial de partidas (determinístico).
- `src/engine/matchSeed.ts` — Geração de seeds e PRNG determinístico (`deriveMatchSeed`, `createMatchRng`).
- `src/engine/seasonEngine.ts` — Calendário, rodadas e progressão de temporada.
- `src/engine/tacticsEngine.ts` — Formações, papéis e compatibilidade posicional (ativo e preservado).
- `src/engine/matchReportNarrative.ts` — Geração narrativa do relatório pós-jogo.
- `src/components/PostMatchReportView.tsx` — Exibição do `MatchReport`.

## Núcleo de Decisão do Treinador
- `src/types/coachDecision.ts` — Contratos e tipos (snapshots, competências, decisões, memória de partida).
- `src/engine/coachDecisionInfrastructure.ts` — Derivação/validação de competências (`deriveCoachCompetencies`, `ensureCoachCompetencies`), IDs e memória.
- `src/engine/coachDecisionEngine.ts` — Avaliação e julgamento tático (`CoachEvaluationInput`, `CoachJudgmentResult`, `CoachEvaluationResult`).
- Testes: `src/engine/coachDecisionInfrastructure.test.ts`, `src/engine/coachDecisionEngine.test.ts`.

## Inteligência Artificial
- Personagens: `src/ai/playerAI.ts`, `src/ai/presidentAI.ts`, `src/ai/staffAI.ts`, `src/ai/pressAI.ts`, `src/ai/agentAI.ts`.
- Personalidade e memória: `src/ai/characterPersonality.ts`, `src/ai/characterMemory.ts`.
- Contexto e validação: `src/ai/aiContextBuilder.ts`, `src/ai/aiResponseValidator.ts`, `src/ai/aiClient.ts`, `src/ai/aiUsageManager.ts`.
- Proteção de estado: `src/ai/aiActionGateway.ts`, `src/ai/aiStateGuard.ts`, `src/ai/aiStateTransaction.ts`.
- Backend Gemini: `server/aiRoutes.ts`, `server/aiSessionManager.ts`, `server/geminiProvider.ts`.
- Interfaces de conversação: `ConversationsView.tsx`, `PlayerConversationPanel.tsx`, `AgentConversationPanel.tsx`, `StaffConversationPanel.tsx`, `PresidentOfficePanel.tsx`, `PressInterviewRoom.tsx`, `TechnicalMeetingPanel.tsx`, `AIDiagnosticsPanel.tsx`.

## Elenco, Base, Olheiros e Comissão Técnica
- `src/engine/playerIdentityEngine.ts` — Identidade e atributos dos jogadores.
- `src/engine/playerBehaviorEngine.ts` — Comportamento e reações.
- `src/engine/youthAcademyEngine.ts`, `src/engine/youthDevelopmentEngine.ts` — Categorias de base e evolução.
- `src/engine/regionalCaptureEngine.ts` — Captação regional.
- `src/engine/scoutingEngine.ts`, `src/engine/scoutingCatalog.ts` — Sistema de olheiros.
- `src/engine/staffMarketEngine.ts` — Mercado de treinadores e comissão técnica.

## Mercado, Finanças e Governança
- `src/engine/autonomousMarketEngine.ts` — Movimentações autônomas do mercado.
- `src/engine/negotiationEngine.ts` — Negociações de transferências.
- `src/engine/loanEngine.ts` — Empréstimos.
- `src/engine/transferWindowRules.ts` — Regras de janela.
- `src/engine/financialGovernanceEngine.ts` — Finanças e limites.
- `src/engine/governanceEngine.ts`, `src/engine/ceoCabinetEngine.ts` — Governança e gabinete executivo.
- `src/engine/hometownEngine.ts` — Cidade natal e contexto local.
- `src/engine/newsEngine.ts`, `src/engine/pressRepercussionEngine.ts` — Notícias e repercussão de imprensa.
- `src/engine/presidentConversationEngine.ts` — Conversas presidenciais.
- `src/engine/footballEcosystemEngine.ts`, `src/engine/worldPopulationEngine.ts` — Ecossistema e população mundial.
