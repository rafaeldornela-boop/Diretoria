# Catálogo de Motores e Módulos (`ENGINE_MAP`)

Inventário completo dos módulos de produção do repositório (**`51` em `src/engine/`**, **`16` em `src/ai/`**, **`3` em `server/`**, **`2` em `src/data/`**, **`2` em `src/types/`**, **`3` em `src/utils/`**), com contagem de linhas e atribuições verificadas no código atual.

> Arquivos de teste (`*.test.ts`) e a pasta `src/engine/validation/` estão listados ao final para manter o catálogo focado em runtime de produção.

---

## 1. `src/engine/` — Motores Determinísticos (`51` módulos)

### 1.1 Partidas, Táticas e Decisão do Treinador

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/matchSimulationEngine.ts` | 5.334 | Único motor oficial de partidas (`simulateMatch`). Gera placar, eventos, telemetria, lesões de partida (`origin: 'match'`), notas e `MatchReport`. |
| `src/engine/matchResultApplication.ts` | 245 | Simulação instantânea (`simulateMatchInstant`) e aplicação do resultado ao `GameState` (`applyMatchResultCore`, `applyMatchResultToState`). Contém fallback de pênaltis com `Math.random()` na linha `68` quando `isKnockout && !result.winnerClubId` e há empate. |
| `src/engine/matchReportNarrative.ts` | 355 | Geração de reações e narrativa pós-jogo (`generatePostMatchReactions`) sem chamadas de IA generativa. |
| `src/engine/matchPresentationHelper.ts` | 349 | Reconstrução de snapshots minuto a minuto (`buildLiveMatchSnapshotAtMinute`) e decisões do treinador para `LiveMatchView` e `PostMatchReportView`. |
| `src/engine/matchSeed.ts` | 24 | Derivação de seed por partida e PRNG reproduzível (`deriveMatchSeed`, `createMatchRng`). |
| `src/engine/tacticsEngine.ts` | 1.191 | Formações, slots, compatibilidade papel/posição, adequação posicional, escalação automática e regras de liberação de atletas (`canClubReleaseSeniorPlayer`). |
| `src/engine/coachDecisionEngine.ts` | 3.626 | Motor de avaliação e julgamento tático do treinador durante a partida (substituições, ajustes, lesões, pós-gol). |
| `src/engine/coachDecisionInfrastructure.ts` | 767 | Competências, traços de personalidade, perfil de partida, memória tática e snapshots do treinador (`ensureCoachCompetencies`, `ensureCoachPersonalityTraits`, `buildCoachMatchProfile`). |
| `src/engine/coachLineupEngine.ts` | 799 | Escalação delegada pelo treinador, avisos médicos pré-jogo e rotação por retorno ao jogo (RTP). |

### 1.2 Temporada, Competições e Orquestração

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/seasonEngine.ts` | 1.280 | Orquestrador central: `createNewGameState`, `advanceRoundAndSimulateOthers` (usa `Math.random()` em `900–901` na escolha de jogador para relatório passivo de olheiro) e `startNextSeason` (calcula acesso/rebaixamento inline em `1080–1148`). Reexporta APIs de `seasonCompetitions`, `matchResultApplication`, `seasonTransferActions` e `seasonScoutingActions`. |
| `src/engine/seasonCompetitions.ts` | 606 | Tabela de ligas, chaves de copas, classificação, `computeBrazilianPromotionsAndRelegations` (usada internamente por `computeSeasonAwards` na linha `569`, não diretamente por `startNextSeason`) e premiações (`TOTAL_SEASON_ROUNDS`, `generateLeagueSchedule`, `advanceCupBracketsAfterRound`, `computeSeasonAwards`). |
| `src/engine/seasonRoundFinances.ts` | 189 | Fechamento financeiro semanal e loop da cidade natal durante o avanço de rodada (`applyWeeklyClubFinancesAndTownLoop`). |
| `src/engine/seasonTransferActions.ts` | 218 | Ações de transferência da camada de temporada (`evaluateTransferOffer`, `executeTransfer`, `sellUserPlayer` — esta última usa `Math.random()` na linha `191` para escolher o comprador). |
| `src/engine/seasonScoutingActions.ts` | 227 | Ações de observação e relatórios de olheiros (`toggleObservePlayer`, `deepenMissionCandidateObservation`, `requestScoutReportForPlayer`). |

### 1.3 Ecossistema, Mercado, Negociações e Empréstimos

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/footballEcosystemEngine.ts` | 3.136 | Ecossistema de formação, compensações de solidariedade, histórico de transferências, ciclo anual e fachada que reexporta `getEligibleLoanDestinations` e `EligibleLoanDestination`. Contém também `evaluateManualLoanOffer` e `loanPlayerToClub` (sem chamadores em produção). |
| `src/engine/worldPopulationEngine.ts` | 1.406 | População mundial, aposentadorias, perfis regionais, seeds de carreira (`DEFAULT_WORLD_SEED`, `deriveCareerWorldSeed`, `runAnnualWorldPopulationCycle`). |
| `src/engine/autonomousMarketEngine.ts` | 2.817 | Mercado autônomo entre clubes de IA (compras, vendas, empréstimos, agentes livres, reposições e ofertas recebidas). |
| `src/engine/negotiationEngine.ts` | 2.771 | Negociações de compra/venda/renovação, relacionamento entre clubes, rivalidades, promessas de papel, cláusulas de revenda e bônus condicionais. |
| `src/engine/loanEngine.ts` | 2.230 | Ciclo oficial de empréstimos (simples, opção e obrigação de compra), avaliação de propostas, execução, monitoramento por rodada, retorno e conversão definitiva. Consome `loanEligibility.ts` diretamente. |
| `src/engine/loanEligibility.ts` | 122 | Extraído na Etapa 6 (Passo 6.1): `EligibleLoanDestination` e `getEligibleLoanDestinations` (descoberta determinística de clubes elegíveis com limite `squad.length >= 26` e sem ciclos). |
| `src/engine/transferWindowRules.ts` | 102 | Janelas de transferência e permissão de operações de mercado (`TRANSFER_WINDOWS`, `getTransferWindowStatus`, `canExecuteMarketOperation`). |

### 1.4 Jogadores, Identidade e Camada Comportamental

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/playerIdentityEngine.ts` | 1.262 | Atributos, descrições, traços especiais, utilitário `clamp`, PRNG por seed (`createSeededRng`) e migração de identidade (`migrateGameStateIdentity`). |
| `src/engine/playerEligibility.ts` | 63 | Predicados base sem acoplamento circular: `isPlayerActive`, `isYouthAcademyPlayer`, `isSeniorSquadPlayer`, `hasLeaveStarted`, `isPlayerUnavailableBehaviorally`. |
| `src/engine/playerBehaviorEngine.ts` | 61 | Fachada pública (zero lógica própria) reexportando `playerEligibility`, `playerBehaviorCore`, `playerPersonalLifeEngine`, `playerPersonalLeaveEngine`, `playerDialogueEngine`, `playerBehaviorCycleEngine` e `playerAIProposalEngine`. |
| `src/engine/playerBehaviorCore.ts` | 1.152 | Perfis comportamentais, traços de personalidade, clima de vestiário, modificadores de partida/renovação, memória e migração (`migrateBehavioralSystemState`). |
| `src/engine/playerBehaviorCycleEngine.ts` | 1.312 | Avanço de rodada e de temporada do subsistema comportamental (`advanceBehavioralRound`, `advanceBehavioralSeason`). |
| `src/engine/playerDialogueEngine.ts` | 1.248 | Diálogos encadeados determinísticos com jogadores (`startChainedDialogue`, `advanceChainedDialogueTurn`). |
| `src/engine/playerPersonalLifeEngine.ts` | 1.132 | Eventos pessoais, disciplinares e jurídicos raros, e prontidão de abertura (`evaluatePersonalDisclosureReadiness`, `applyPersonalLifeEvent`). |
| `src/engine/playerPersonalLeaveEngine.ts` | 704 | Licenças pessoais (solicitação, roteamento, cooldown, disponibilidade em treino e partida). |
| `src/engine/playerAIProposalEngine.ts` | 436 | Aplicação validada de propostas originadas pela IA de jogador (`applyValidatedPlayerAIProposal`). |

### 1.5 Departamento Médico, Carga Física e Retorno ao Jogo (RTP)

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/injuryEngine.ts` | 1.994 | Lesões de partida (`origin: 'match'`) e de treinamento profissional (`origin: 'training'` via `advanceProTrainingInjuriesRound`), recorrência, risco por família/área anatômica, recuperação por rodada, suporte médico do clube e `migrateInjurySystemState`. |
| `src/engine/physicalLoadEngine.ts` | 850 | Exposição recente de carga física, recomendações de treino e qualidade de dados de carga. |
| `src/engine/returnToPlayEngine.ts` | 800 | Status clínico, fases de recondicionamento, liberação esportiva e contagem de jogos pós-liberação (RTP). |
| `src/engine/medicalIntelligenceEngine.ts` | 1.243 | Lente de percepção médica (fato vs estimativa), nível de confiança, alertas qualitativos e recomendações para comissão/diretoria. |
| `src/engine/playerMedicalBehaviorEngine.ts` | 946 | Psicologia médica do atleta (tolerância, ocultação/comunicação de dor, impacto na relação com o treinador). |

### 1.6 Base, Captação Regional e Olheiros

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/youthAcademyEngine.ts` | 2.147 | Categorias de base, infraestrutura, staff de base, fornadas anuais, IA de base e `migrateYouthAcademyState`. |
| `src/engine/youthDevelopmentEngine.ts` | 2.899 | Planos individuais, programas especiais, lesões de treino de base, evolução contínua por rodada (`advanceYouthDevelopmentRound`) e `migrateYouthDevelopmentState`. |
| `src/engine/regionalCaptureEngine.ts` | 2.892 | Rede de captação regional, parceiros, pool geográfico de talentos, manutenção anual e `migrateCaptureNetworkState`. |
| `src/engine/scoutingEngine.ts` | 2.176 | Missões de observação, relatórios com incerteza de atributos/potencial e `migrateScoutingState`. |
| `src/engine/scoutingCatalog.ts` | 666 | Catálogo de posições e características observáveis de olheiros. |

### 1.7 Governança, Finanças, Comissão Técnica, Cidade Natal e Imprensa

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/governanceEngine.ts` | 1.738 | Estrutura de governança, cargos vagos, expiração de propostas (`expireStaleProposals`), decisões executivas e `migrateGovernanceState`. |
| `src/engine/financialGovernanceEngine.ts` | 1.826 | Política financeira, objetivos institucionais, projetos estratégicos por rodada e `ensureFinancialGovernanceFields`. |
| `src/engine/ceoCabinetEngine.ts` | 1.380 | Gabinete executivo do CEO e decisões urgentes bloqueantes (`getBlockingUrgentCEODecisions`). |
| `src/engine/staffMarketEngine.ts` | 1.444 | Mercado de comissão técnica e olheiros, salários, multas rescisórias e `ensureStaffMarketState`. |
| `src/engine/hometownEngine.ts` | 1.539 | Cidade natal, criação inicial de staff/dono/cidade (`createInitialTownAndOwner`, `createInitialClubStaff`) e propostas de rodada. |
| `src/engine/presidentConversationEngine.ts` | 1.238 | Conversas determinísticas com contatos internos/treinador, confiança e histórico (`createInitialConversations`, `executePresidentConversation`). |
| `src/engine/newsEngine.ts` | 821 | Feed de notícias determinístico e geradores de artigos por evento/rodada (`generateRoundNewsArticles`, `prependNewsArticles`). |
| `src/engine/pressRepercussionEngine.ts` | 1.955 | Repercussão editorial determinística e offline de imprensa, credibilidade de veículos e disposição de jornalistas (`advancePressRepercussionsRound`). |

### 1.8 Persistência, Migrações e Utilitário Determinístico

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/engine/savePersistence.ts` | 107 | Extraído na Etapa 5: leitura/gravação em IndexedDB (`diretoria_saves_db`), fallback `localStorage`, chave legada `tatica_pro_3d_save_v2`. |
| `src/engine/saveMigration.ts` | 141 | Extraído na Etapa 5: `migrateParsedSave` executando validação estrutural, preparações pré-migração, 18 migrações em ordem canônica e ajuste pós-migração. |
| `src/engine/deterministicRng.ts` | 33 | PRNG determinístico compartilhado e utilitário numérico `clamp`. |

---

## 2. `src/ai/` — Inteligência Artificial do Cliente (`16` módulos)

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/ai/index.ts` | 17 | Barrel de exports de `src/ai/*` e reexport de `pressRepercussionEngine`. |
| `src/ai/types.ts` | 402 | Tipos de requisição, resposta, schemas, modelos Gemini e contratos de IA. |
| `src/ai/characterPersonality.ts` | 368 | Arquétipos, motivações, sensibilidades e estilo de comunicação dos personagens. |
| `src/ai/characterMemory.ts` | 387 | Memória episódica, promessas ativas e relações dos personagens. |
| `src/ai/aiContextBuilder.ts` | 475 | Construção sanitizada do contexto enviado aos endpoints de IA. |
| `src/ai/aiResponseValidator.ts` | 682 | Definição dos `13` `AI_RESPONSE_SCHEMAS` e validação estrutural estrita (`validateStructuredResponse`). |
| `src/ai/aiUsageManager.ts` | 374 | Controle de taxa (RPM), limite diário de requisições e orçamento de tokens. |
| `src/ai/aiClient.ts` | 59 | Cliente HTTP do navegador para `/api/ai/*`. |
| `src/ai/aiActionGateway.ts` | 517 | Fronteira de segurança: bloqueia mutações proibidas (`FORBIDDEN_ENGINE_MUTATIONS`) e libera apenas ações consultivas permitidas (`ALLOWED_AI_ADVISORY_ACTIONS`). |
| `src/ai/aiStateGuard.ts` | 288 | Snapshot e validação de integridade do estado entre pedido e resposta da IA (`captureAIRequestGuard`, `validateAIRequestGuard`). |
| `src/ai/aiStateTransaction.ts` | 310 | Aplicação transacional e atômica de resultados de IA (`applyAIStateOperation`, `reduceAIStateStore`). |
| `src/ai/presidentAI.ts` | 1.449 | IA presidencial, reuniões executivas e `migrateClubPresidentState`. |
| `src/ai/playerAI.ts` | 1.577 | Diálogos e memória de IA de jogadores e `migratePlayerAIDialoguesState`. |
| `src/ai/staffAI.ts` | 3.306 | Diálogos e reuniões técnicas da comissão/diretores e `migrateStaffAIState`. |
| `src/ai/pressAI.ts` | 2.482 | Coletivas, artigos, veículos de imprensa e `migratePressAIState`. |
| `src/ai/agentAI.ts` | 259 | Persona e respostas de empresários/agentes de atletas. |

---

## 3. `server.ts` e `server/` — Backend Express (`4` arquivos)

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `server.ts` | 81 | Bootstrap Express na porta `3000` (ou `PORT`/`--port`), limite JSON `256kb`, monta `/api/ai`, Vite middleware em dev e estático `dist/` em prod. |
| `server/aiRoutes.ts` | 493 | Rotas `GET /health`, `GET /usage`, `POST /test-connection`, `POST /generate`; autenticação opcional por `AI_ADMIN_TOKEN`. |
| `server/geminiProvider.ts` | 436 | Integração oficial com `@google/genai`, whitelist de `5` modelos (padrão `gemini-3.5-flash-lite`), bloqueio de modelos legados, timeout e retry controlado. |
| `server/aiSessionManager.ts` | 140 | Gestão de sessões, sanitização de inputs/IDs e persistência de uso (`FileAIUsagePersistence`). |

---

## 4. Dados, Tipos, Utilitários e Scripts

| Arquivo | Linhas | Responsabilidade |
| --- | ---: | --- |
| `src/data/brazilianClubsData.ts` | 1.370 | Base de clubes brasileiros (séries, estádios, elencos/identidade base). |
| `src/data/worldDatabase.ts` | 1.502 | Geração da base mundial (`generateWorldDatabase`), cálculo de valor de mercado e salário semanal. |
| `src/types/game.ts` | 3.682 | Contratos centrais de `GameState`, `Club`, `Player`, empréstimos, governança, base, imprensa e finanças. |
| `src/types/coachDecision.ts` | 496 | Contratos do núcleo de decisão do treinador (competências, snapshots, decisões e memória de partida). |
| `src/utils/calendarHelper.ts` | 535 | Mapeamento de semanas, blocos de período e agenda da temporada. |
| `src/utils/medicalDisplay.ts` | 389 | Formatação qualitativa e distinção visual entre fatos e estimativas médicas. |
| `src/utils/format.ts` | 26 | Utilitários de formatação monetária e numérica. |
| `scripts/benchmarkSeason.ts` | — | Benchmark isolado de temporada completa (`seed=1234`, `3` execuções, limite mediana `< 20.000 ms`). |
| `scripts/validateCoachBehavior.ts` | — | Script de validação comportamental do treinador (acompanhado por `validateCoachBehavior.test.ts`). |

---

## 5. Harness de Validação e Testes

- **`63` arquivos `*.test.ts`** distribuídos em `scripts/` (`1`), `src/ai/` (`9`), `src/engine/` (`48`), `src/engine/validation/` (`3`) e `src/utils/` (`2`).
- **`src/engine/validation/`** (`11` arquivos): harnesses e auditorias de longo prazo para inteligência médica, recuperação clínica e vida pessoal (`longTermMedicalAudit.ts`, `medicalValidationHarness.ts`, `medicalValidationMetrics.ts`, `diagnoseMedicalIntelligence.ts`, `experiments73d3.ts`, runners `run*.ts` e seus respectivos `.test.ts`).
- Execução unificada via `npm run validate` (`typecheck` → `lint` → `test` → `build`).
