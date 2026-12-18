# Arquitetura do DIRETORIA

Documento de referência rápida verificado no repositório atual. Sempre confirme detalhes sensíveis diretamente no código-fonte.

## 1. Stack Tecnológica

- **Frontend**: React 19 (`react`, `react-dom`), Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react`, `motion`.
- **Linguagem**: TypeScript (`typescript` 7.x, `tsx` para execução/testes).
- **Backend leve**: Express 4 (`server.ts`) montando rotas de IA em `/api/ai` (`server/aiRoutes.ts`).
- **IA generativa**: `@google/genai` (Gemini) no lado servidor via `server/geminiProvider.ts`.
- **Build & Checks**:
  - `npm run dev` → `tsx server.ts`
  - `npm run build` → `vite build`
  - `npm run lint` → `tsc --noEmit`

## 2. Organização das Pastas

```text
Diretoria/
├── server.ts                  # Servidor Express + Vite middleware (dev) / estático (prod)
├── server/                    # Infraestrutura server-side da IA (Gemini, sessões, rotas)
├── public/assets/images/      # Imagens estáticas de ambientação
└── src/
    ├── App.tsx                # Shell principal e estado global da aplicação
    ├── main.tsx               # Ponto de entrada React
    ├── ai/                    # Personas, memória, contexto, gateway/guard/transaction e testes
    ├── assets/images/         # Emblemas e assets importados pelo bundle
    ├── components/            # Views, modais e painéis de UI
    ├── data/                  # Dados base de clubes brasileiros e banco mundial
    ├── engine/                # Motores determinísticos do jogo e testes
    ├── types/                 # Contratos TypeScript (game.ts, coachDecision.ts)
    └── utils/                 # Auxiliares (calendarHelper.ts, format.ts)
```

## 3. Motor Oficial de Partidas

- **Único motor oficial**: `src/engine/matchSimulationEngine.ts`.
- **Aleatoriedade determinística**: `src/engine/matchSeed.ts` (`deriveMatchSeed`, `createMatchRng`).
- **Narrativa pós-jogo**: `src/engine/matchReportNarrative.ts`.
- **Visualização**: `src/components/PostMatchReportView.tsx`.
- **Fluxo oficial**: `advanceRoundAndSimulateOthers()` → `simulateMatch()` → `MatchReport` → `PostMatchReportView`.
- O antigo motor 3D foi removido. `metadata.json` ainda possui texto legado (`"Tática Pro 3D"`), mas não há Three.js nem motor 3D no código.

## 4. Sistema Tático e Núcleo de Decisão do Treinador

- **Táticas**: `src/engine/tacticsEngine.ts` (ativo e preservado) + `src/components/TacticsView.tsx`.
- **Decisão do Treinador**:
  - Tipos: `src/types/coachDecision.ts`.
  - Infraestrutura: `src/engine/coachDecisionInfrastructure.ts` (competências, perfil, memória de partida, snapshots).
  - Motor: `src/engine/coachDecisionEngine.ts` (avaliação e julgamento tático).
  - Testes: `coachDecisionInfrastructure.test.ts` e `coachDecisionEngine.test.ts`.

## 5. Temporadas, Competições e Ecossistema

- **Temporada**: `src/engine/seasonEngine.ts`, `src/utils/calendarHelper.ts`.
- **Ecossistema / Mundo**: `src/engine/footballEcosystemEngine.ts`, `src/engine/worldPopulationEngine.ts`.
- **Dados base**: `src/data/brazilianClubsData.ts`, `src/data/worldDatabase.ts`.

## 6. Jogadores, Elenco, Base e Comissão Técnica

- **Identidade e comportamento**: `src/engine/playerIdentityEngine.ts`, `src/engine/playerBehaviorEngine.ts`.
- **Base e captação**: `src/engine/youthAcademyEngine.ts`, `src/engine/youthDevelopmentEngine.ts`, `src/engine/regionalCaptureEngine.ts`.
- **Olheiros**: `src/engine/scoutingEngine.ts`, `src/engine/scoutingCatalog.ts`.
- **Comissão técnica**: `src/engine/staffMarketEngine.ts`.

## 7. Mercado, Finanças e Governança

- **Mercado e negociações**: `src/engine/autonomousMarketEngine.ts`, `src/engine/negotiationEngine.ts`, `src/engine/loanEngine.ts`, `src/engine/transferWindowRules.ts`.
- **Finanças e governança**: `src/engine/financialGovernanceEngine.ts`, `src/engine/governanceEngine.ts`, `src/engine/ceoCabinetEngine.ts`, `src/engine/hometownEngine.ts`.
- **Notícias e imprensa**: `src/engine/newsEngine.ts`, `src/engine/pressRepercussionEngine.ts`.

## 8. Sistema de IA

- **Servidor**: `server/aiRoutes.ts`, `server/aiSessionManager.ts`, `server/geminiProvider.ts`.
- **Cliente e validação**: `src/ai/aiClient.ts`, `src/ai/aiContextBuilder.ts`, `src/ai/aiResponseValidator.ts`, `src/ai/aiUsageManager.ts`.
- **Segurança de estado**: `src/ai/aiActionGateway.ts`, `src/ai/aiStateGuard.ts`, `src/ai/aiStateTransaction.ts`.
- **Personagens**: `src/ai/playerAI.ts`, `src/ai/presidentAI.ts`, `src/ai/staffAI.ts`, `src/ai/pressAI.ts`, `src/ai/agentAI.ts`, `src/ai/characterPersonality.ts`, `src/ai/characterMemory.ts`.

## 9. Interface Principal

- Hub e navegação: `src/App.tsx`, `src/components/TitleScreen.tsx`, `src/components/ClubHubView.tsx`, `src/components/OverviewAndSquadView.tsx`.
- Conversas e reuniões: `ConversationsView.tsx`, `PlayerConversationPanel.tsx`, `AgentConversationPanel.tsx`, `StaffConversationPanel.tsx`, `PresidentOfficePanel.tsx`, `PressInterviewRoom.tsx`, `TechnicalMeetingPanel.tsx`, `AIDiagnosticsPanel.tsx`.
