# Arquitetura do DIRETORIA

Documentação técnica verificada diretamente contra o código-fonte atual do repositório. Complementa e preserva as regras permanentes em `AGENTS.md` e as referências existentes em `.agents/skills/diretoria-development/`.

> **Status do repositório analisado**: `128` arquivos TypeScript/TSX de produção (excluindo testes), `63` arquivos de teste automatizado (`src/**/*.test.ts` e `scripts/*.test.ts`), `0` dependências circulares (runtime ou `type`-only).

---

## 1. Identidade e Princípios Arquiteturais

- **Escopo**: simulador pessoal (*single-player*) de gestão de futebol com foco em profundidade de simulação, decisões administrativas e personagens com personalidade e memória.
- **Motor oficial único de partidas**: `src/engine/matchSimulationEngine.ts` (`simulateMatch`). O antigo motor 3D foi removido; não há dependência de Three.js.
- **Determinismo e limites verificados**: grande parte dos motores centrais usa PRNG semeado (`src/engine/matchSeed.ts`, `src/engine/deterministicRng.ts`, `createSeededRng` em `src/engine/playerIdentityEngine.ts`, `worldSeed`), mas o código de produção ainda possui pontos com `Math.random()` não semeado (ver seção de delimitação em `docs/DATA_FLOW.md`). Por isso, não se deve classificar indistintamente todos os fluxos do jogo como reproduzíveis apenas por seed.
- **Separação entre simulação e IA generativa**: o Gemini (`@google/genai`) atua exclusivamente no backend (`server/geminiProvider.ts`) para diálogo, interpretação e narrativa de personagens. Qualquer efeito sobre o `GameState` passa por validação determinística (`src/ai/aiActionGateway.ts`, `src/ai/aiStateGuard.ts`, `src/ai/aiStateTransaction.ts`).
- **Persistência local-first**: o estado da carreira (`GameState`) é salvo localmente no navegador em IndexedDB com fallback para `localStorage` (`src/engine/savePersistence.ts`) e migração idempotente (`src/engine/saveMigration.ts`).

---

## 2. Stack Tecnológica

Extraída de `package.json`, `vite.config.ts` e `tsconfig.json`:

| Camada | Tecnologia | Uso no repositório |
| --- | --- | --- |
| Interface | React `19.0.1`, `react-dom`, `lucide-react`, `motion` | SPA e modais/painéis em `src/components/` |
| Estilo | Tailwind CSS `4.3.3` (`@tailwindcss/vite`) | `src/index.css` |
| Build | Vite `8.3.0`, `@vitejs/plugin-react` | `npm run build` (`vite build`), alias `@` → raiz, plugin `copy-unbundled-src-assets` |
| Linguagem | TypeScript `7.0.2` (`noEmit: true`, target `ES2022`) | `npm run typecheck` (`tsc --noEmit`) |
| Execução / Testes | `tsx` `4.21.0` + `node:test` nativo | `npm run dev`, `npm run test`, `npm run benchmark:season` |
| Lint | ESLint `10.17.0` (`eslint.config.js`) | `npm run lint` (`eslint .`) |
| Backend leve | Express `4.21.2`, `dotenv` | `server.ts` (porta padrão `3000`, proxy `/api/ai` + Vite middleware em dev / `dist/` em prod) |
| IA generativa | `@google/genai` `2.4.0` | `server/geminiProvider.ts` (modelo padrão `gemini-3.5-flash-lite`) |
| Gerenciador de lock | Bun `1.4.5` (`bun.lock`) | Instalação congelada no CI/CD (`bun install --frozen-lockfile`) |

---

## 3. Estrutura de Diretórios

```text
Diretoria/
├── AGENTS.md                        # Regras permanentes de desenvolvimento
├── .agents/skills/                  # Skill e referências internas do projeto
├── .env.example                     # Variáveis de ambiente documentadas (sem segredos)
├── .github/workflows/               # CI Validation e Deploy to GitHub Pages
├── bun.lock                         # Lockfile congelado usado pelo CI/CD
├── docs/                            # Documentação arquitetural (esta pasta)
├── index.html                       # Ponto de entrada HTML da SPA
├── metadata.json                    # Metadados do applet (contém texto legado "3D")
├── package.json                     # Scripts e dependências
├── public/assets/images/            # Assets estáticos públicos
├── scripts/                         # Benchmark isolado e validação comportamental
├── server.ts                        # Servidor Express + Vite middleware / estático
├── server/                          # 3 módulos server-side de IA (rotas, sessão, Gemini)
├── src/
│   ├── main.tsx                     # Montagem React (6 linhas)
│   ├── App.tsx                      # Shell principal, navegação e ciclo de save (2.313 linhas)
│   ├── index.css                    # Estilos globais Tailwind
│   ├── ai/                          # 16 módulos de personas, memória, validação e transações
│   ├── assets/images/               # Emblemas e imagens referenciadas pelo app
│   ├── components/                  # 40 componentes React (31.222 linhas totais)
│   ├── data/                        # 2 bancos de dados (clubes BR e mundo)
│   ├── engine/                      # 51 módulos determinísticos + validação e testes
│   │   └── validation/              # Harness e auditorias de longo prazo (11 arquivos)
│   ├── types/                       # Contratos TypeScript (game.ts e coachDecision.ts)
│   └── utils/                       # 3 utilitários puros (calendário, formato, exibição médica)
├── tsconfig.json
└── vite.config.ts
```

---

## 4. Visão Geral em Camadas (Mermaid)

```mermaid
flowchart TB
  subgraph Client["Camada de Interface (Browser / SPA)"]
    Main["src/main.tsx"]
    App["src/App.tsx (Shell & Navegação)"]
    Views["src/components/* (40 componentes)"]
    Utils["src/utils/* (3 módulos)"]
  end

  subgraph Persist["Persistência & Migrações"]
    SP["src/engine/savePersistence.ts"]
    SM["src/engine/saveMigration.ts"]
    IDB[("IndexedDB / localStorage")]
  end

  subgraph Core["Camada de Simulação Determinística (src/engine/*)"]
    Season["seasonEngine.ts (Orquestrador)"]
    Match["matchSimulationEngine.ts (Motor Oficial)"]
    Tactics["tacticsEngine.ts & coachDecisionEngine.ts"]
    Eco["footballEcosystemEngine.ts & loanEligibility.ts"]
    Market["autonomousMarketEngine.ts, negotiationEngine.ts, loanEngine.ts"]
    People["playerIdentityEngine.ts, playerBehaviorEngine.ts, injuryEngine.ts"]
    Gov["governanceEngine.ts, financialGovernanceEngine.ts, ceoCabinetEngine.ts"]
    Youth["youthAcademyEngine.ts, youthDevelopmentEngine.ts, regionalCaptureEngine.ts, scoutingEngine.ts"]
  end

  subgraph AIFront["Camada de IA do Cliente (src/ai/*)"]
    Personas["presidentAI / playerAI / staffAI / pressAI / agentAI"]
    Safety["aiActionGateway / aiStateGuard / aiStateTransaction"]
    ClientAI["aiClient.ts / aiContextBuilder.ts / aiResponseValidator.ts"]
  end

  subgraph Backend["Backend Express (server.ts + server/*)"]
    Srv["server.ts (/api/ai)"]
    Routes["server/aiRoutes.ts"]
    Session["server/aiSessionManager.ts"]
    Provider["server/geminiProvider.ts"]
    Gemini[("Google Gemini API")]
  end

  subgraph Foundation["Fundação Compartilhada"]
    Types["src/types/game.ts & coachDecision.ts"]
    Data["src/data/brazilianClubsData.ts & worldDatabase.ts"]
  end

  Main --> App
  App --> Views
  App --> SP
  SP --> SM
  SP <--> IDB
  App --> Season
  App --> Safety
  App --> Personas
  Views --> ClientAI
  ClientAI -. "HTTP JSON (/api/ai/*)" .-> Srv
  Srv --> Routes
  Routes --> Session
  Routes --> Provider
  Provider -. "@google/genai" .-> Gemini

  Season --> Match
  Season --> Eco
  Season --> Market
  Season --> People
  Season --> Gov
  Season --> Youth
  Match --> Tactics
  Match --> People
  Market --> Eco
  Gov --> People
  Safety --> Personas

  Core --> Types
  Core --> Data
  Core --> Utils
  AIFront --> Types
  SM --> Core
  SM --> Personas
```

---

## 5. Camada de Interface (`src/App.tsx` e `src/components/`)

`src/App.tsx` gerencia o estado global `gameState`, a tela inicial (`TitleScreen`), o ciclo de autosave, a trava de execução de partida (`matchRunLockRef`) e as `17` abas/views ativas:

- **Hub e agenda**: `overview` (`ClubHubView`), `calendar` (`CalendarView`), `news` (`NewsView`), `stats` (`StatsAndLeaguesView`).
- **Partida**: `live_match` (`LiveMatchView`), `match_report` (`PostMatchReportView`).
- **Futebol e base**: `squad` (`SquadView`), `tactics` (`TacticsView`), `youth` (`YouthAcademyView`), `scouting` (`ScoutingView`).
- **Mercado e finanças**: `transfers` (`TransfersView`), `finances` (`FinancesView`), `infrastructure` (`InfrastructureView`).
- **Pessoas e governança**: `conversations` (`ConversationsView`), `board_staff` (`BoardAndStaffView`), `hometown` (`HometownView`), `owner` (`OwnerProfileView`).
- **Modais globais montados por `App.tsx`**: `PlayerDetailModal`, `TransferNegotiationModal`, `SeasonEndModal`, `SeasonPlanningModal`, `UrgentCEODecisionsModal`.

Os demais `16` arquivos em `src/components/` são subpainéis e componentes reutilizáveis compostos dentro das views acima (por exemplo: `PlayerConversationPanel`, `AgentConversationPanel`, `StaffConversationPanel`, `PresidentOfficePanel`, `PressInterviewRoom`, `PressOutletsDirectory`, `TechnicalMeetingPanel`, `AIDiagnosticsPanel`, `YouthDevelopmentPanel`, `RegionalCapturePanel`, `ScoutingMissionsPanel`, `PlayerMedicalUI`, `ClubCreationModal`, `RealClubPickerModal`, `CharacterPortrait`, `OverviewAndSquadView`).

---

## 6. Infraestrutura de IA e Backend

O servidor Express (`server.ts`) limita payloads de `/api` em `256kb`, garante resposta JSON `404` para rotas `/api/*` inexistentes e monta `createAIRouter()` em `/api/ai` (`server/aiRoutes.ts`):

- `GET /api/ai/health`: estado não sensível, modelo padrão, lista de modelos suportados, limites e flags de segurança (nunca expõe `GEMINI_API_KEY`).
- `GET /api/ai/usage`: snapshot de uso/orçamento diário via `AIUsageManager`.
- `POST /api/ai/test-connection`: teste controlado com cooldown (`15s`) e suporte opcional a `AI_ADMIN_TOKEN`.
- `POST /api/ai/generate`: geração estruturada validada contra os `13` schemas JSON definidos em `src/ai/aiResponseValidator.ts` (`health_probe`, `character_dialogue`, `president_dialogue`, `player_dialogue`, `staff_dialogue`, `staff_meeting`, `tactical_analysis`, `press_interpretation`, `press_article`, `press_interview_start`, `press_interview_publish`, `market_advisory`, `decision_support`).

Modelos permitidos em `server/geminiProvider.ts`: `gemini-3.5-flash-lite` (padrão), `gemini-4-hydrogen`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-4-argon` (modelos legados `1.5`/`2.0`/`gemini-pro` são bloqueados).

No cliente, toda proposta gerada por IA com potencial efeito em `GameState` passa por `aiActionGateway.ts` (lista explícita de mutações proibidas e permitidas), `aiStateGuard.ts` (snapshot/checagem de obsolescência e vínculo do personagem) e `aiStateTransaction.ts` (commit atômico).

---

## 7. Pipeline CI/CD (`.github/workflows/`)

- **`ci.yml` (`CI Validation`)**: disparado em `pull_request`, `push` na `main` e `workflow_dispatch`; concorrência por branch com `cancel-in-progress: true`. Executa dois jobs com Node `22` e Bun `1.4.5` (`bun install --frozen-lockfile`):
  1. `validate`: `npm run typecheck`, `npm run lint`, `npm run test`, `npm run build`.
  2. `benchmark`: `npm run benchmark:season` (isolado, `seed=1234`, mediana `< 20.000 ms`).
- **`deploy-pages.yml` (`Deploy to GitHub Pages`)**: disparado somente via `workflow_run` após conclusão `success` de `CI Validation` na `main` (para `push` ou `workflow_dispatch`); concorrência `pages` com `cancel-in-progress: false`. Faz checkout exatamente de `head_sha`, reinstala com `bun install --frozen-lockfile`, executa `npm run build` com `VITE_BASE_PATH` e publica `./dist`.

---

## 8. Classificação de Funcionalidades

### Implementadas e ativas em produção
- Motor instantâneo baseado em seed (`matchSimulationEngine.ts`) e visualização pós-jogo (`PostMatchReportView.tsx`) / transmissão baseada em snapshots (`LiveMatchView.tsx` + `matchPresentationHelper.ts`).
- Núcleo de decisão tática do treinador (`coachDecisionInfrastructure.ts`, `coachDecisionEngine.ts`, `coachLineupEngine.ts`) e motor tático (`tacticsEngine.ts`).
- Ciclo completo de temporadas, ligas, copas, acessos/rebaixamentos e premiações (`seasonEngine.ts`, `seasonCompetitions.ts`).
- Ecossistema de futebol, população mundial, base, desenvolvimento individual, captação regional e olheiros.
- Mercado autônomo, negociações com promessas/bônus, empréstimos (simples, opção e obrigação) e elegibilidade desacoplada (`loanEligibility.ts`).
- Sistema médico unificado (lesões de partida e de treinamento profissional/base, recorrência, carga física, inteligência médica, comportamento médico, retorno ao jogo/RTP).
- Camada comportamental modularizada com fachada (`playerBehaviorEngine.ts`), vida pessoal e licenças.
- Governança, metas financeiras, gabinete executivo (`ceoCabinetEngine.ts`), mercado de comissão técnica e cidade natal.
- Infraestrutura de IA client/server com validação de schemas, rate limits, guardião e transações atômicas.
- Persistência IndexedDB + fallback `localStorage` (`savePersistence.ts`) e pipeline de 18 migrações (`saveMigration.ts`).

### Parciais, legadas ou residuais (sem alteração nesta etapa)
- `metadata.json`: mantém nome/descrição legados mencionando `"Tática Pro 3D"` / `"motor de partidas 3D"`, embora o motor 3D não exista mais no código.
- `SAVE_STORAGE_KEY = 'tatica_pro_3d_save_v2'` em `src/engine/savePersistence.ts`: chave legada preservada intencionalmente para manter compatibilidade com saves existentes.
- `server/aiRoutes.ts` (linha 148): campo `phase: 'phase_1_infrastructure'` mantido no payload de `/api/ai/health`.
- `evaluateManualLoanOffer` e `loanPlayerToClub` em `src/engine/footballEcosystemEngine.ts`: funções exportadas e cobertas por testes, mas sem chamadores de produção (o fluxo ativo de produção usa `loanEngine.ts`).
- Limites de elenco mínimo de destino para empréstimos permanecem distintos entre descoberta/avaliação (`>= 26` em `loanEligibility.ts`, `loanEngine.ts` e `evaluateManualLoanOffer`) e execução (`>= 27` em `loanPlayerToClub` e `loanEngine.ts`).
- `.agents/skills/diretoria-development/references/architecture.md`: contém uma nota desatualizada indicando `npm run lint` → `tsc --noEmit`; atualmente `package.json` separa `npm run typecheck` (`tsc --noEmit`) e `npm run lint` (`eslint .`). O arquivo existente foi preservado intacto.

### Planejadas / explicitamente fora de escopo
- Não há código ou stub de multiplayer, contas de usuário, SaaS ou sincronização em nuvem (fora de escopo segundo `AGENTS.md`).
- Motor 3D / Three.js: definitivamente descontinuado e não planejado.
- Eventual consolidação futura das funções legadas de empréstimo em `footballEcosystemEngine.ts` (`evaluateManualLoanOffer`, `loanPlayerToClub`) e unificação dos limites `26`/`27` não foram implementadas nem iniciadas.

---

## 9. Documentação Complementar

- `docs/ENGINE_MAP.md` — catálogo completo dos motores de simulação, módulos de IA, backend, dados e testes.
- `docs/DATA_FLOW.md` — fluxos de partida, rodada, temporada, mercado, IA, persistência e as 18 migrações de save.
- `docs/DEPENDENCY_MAP.md` — grafo de dependências verificado, métricas de fan-in/fan-out, análise de ciclos e riscos estruturais.
- `AGENTS.md` e `.agents/skills/diretoria-development/` — regras permanentes e ADRs do projeto.
