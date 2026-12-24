# Fluxo de Dados, Temporadas, Persistência e Migrações (`DATA_FLOW`)

Rastreamento dos principais fluxos operacionais verificados no código atual do **DIRETORIA**.

---

## 1. Fluxo Oficial de Partida

Conforme `AGENTS.md` e verificado em `src/engine/seasonEngine.ts`, `src/engine/matchSimulationEngine.ts` e `src/components/PostMatchReportView.tsx`:

```mermaid
sequenceDiagram
  actor User as Jogador (UI)
  participant App as src/App.tsx
  participant Season as seasonEngine.ts
  participant Engine as matchSimulationEngine.ts
  participant Coach as coachDecisionEngine.ts
  participant Pres as matchPresentationHelper.ts
  participant View as LiveMatchView / PostMatchReportView

  User->>App: Avançar rodada / jogar partida
  App->>Season: advanceRoundAndSimulateOthers(state)
  Season->>Engine: simulateMatch(fixture, clubs, players, ctx)
  Engine->>Coach: Avaliações táticas / substituições (mesma seed)
  Coach-->>Engine: Decisões validadas
  Engine-->>Season: MatchSimulationOutput (MatchReport único)
  Season-->>App: Novo GameState (resultado, eventos, stats, finanças, IA)
  App->>Pres: buildLiveMatchSnapshotAtMinute / extractPresentedCoachDecisions
  Pres-->>View: Snapshots somente leitura derivados do MatchReport
  View-->>User: Exibição ao vivo (opcional) e relatório pós-jogo
```

- Fonte única de verdade **da partida**: placar, eventos, notas, telemetria e lesões ocorridas durante o jogo nascem de `MatchReport` (`origin: 'match'`).
- **Outras origens de lesão**: existem também lesões decorrentes de treinamento registradas fora do `MatchReport` (`origin: 'training'`): no elenco profissional via `advanceProTrainingInjuriesRound` (`src/engine/injuryEngine.ts:1891–1970`) e nas categorias de base via `advanceYouthDevelopmentRound` (`src/engine/youthDevelopmentEngine.ts:1672–1681`).
- Reprodutibilidade da partida: a simulação principal usa `src/engine/matchSeed.ts` (`deriveMatchSeed` / `createMatchRng`), porém há um fallback não semeado com `Math.random()` em `src/engine/matchResultApplication.ts:68` (desempate por pênaltis quando `targetBefore.isKnockout && !result.winnerClubId` e o placar termina empatado).

---

## 2. Ciclo de Rodada (`advanceRoundAndSimulateOthers`)

Ordem canônica verificada em `src/engine/seasonEngine.ts` (linhas `322–1013`):

1. Preparação de elencos, escalações delegadas (`selectDelegatedCoachLineup`), avisos médicos pré-jogo (`buildPreMatchMedicalAdvisoriesForSquad`) e rotação por RTP (`rotateClubMatchdayLineupForRtp`).
2. Simulação das partidas da rodada via `simulateMatch` (partida do usuário e demais jogos da rodada) e aplicação via `applyMatchResultCore`.
3. Avanço das chaves de copa (`advanceCupBracketsAfterRound`), recuperação física/médica entre rodadas (`advancePlayerInjuryRecovery`, `computeBetweenRoundsFitnessRecovery`), lesões de treino profissional (`advanceProTrainingInjuriesRound`).
4. Finanças semanais e cidade natal (`applyWeeklyClubFinancesAndTownLoop` em `src/engine/seasonRoundFinances.ts`).
5. Atualização de `currentRound` → `nextRound` e atualização de observações/relatórios de olheiros (`advanceScoutingMissionsRound`).
6. Base e captação: `advanceYouthDevelopmentRound(advanceRegionalCaptureRound(afterTick))`.
7. Consequências de negociação: `processRoundNegotiationConsequences`.
8. Atualizações de empréstimos: `processRoundLoanUpdates` (estatísticas, gatilhos de obrigação, prazos de opção).
9. Camada comportamental: `advanceBehavioralRound`.
10. Mercado autônomo: `advanceAutonomousMarketRound`.
11. Governança: `expireStaleProposals` e reposição de propostas da rodada (`generateRoundProposals`) caso haja `< 2` pendentes.
12. Notícias determinísticas: `generateRoundNewsArticles` + `prependNewsArticles`.
13. Repercussão editorial offline (zero chamadas Gemini): `advancePressRepercussionsRound(migratePressAIState(...))`.
14. Projetos estratégicos financeiros: `advanceStrategicProjectsRound`.

---

## 3. Transição de Temporada (`startNextSeason`)

Ordem canônica verificada em `src/engine/seasonEngine.ts` (linhas `1015–1279`):

1. Premiações da liga via `computeSeasonAwards(state, userClub.leagueId)` (linha `1017`). **Nota importante**: `computeBrazilianPromotionsAndRelegations()` (`src/engine/seasonCompetitions.ts:486`) **não** é chamada diretamente por `startNextSeason()`; ela é invocada apenas internamente por `computeSeasonAwards()` (`src/engine/seasonCompetitions.ts:569`) para preencher os campos `promotions` e `relegations` do resumo `SeasonAward`.
2. Coleta de `championClubIds` (líderes das ligas e campeões de copa), cálculo de `leagueRank` e `prizeMoney` (`1018–1035`).
3. Desenvolvimento e IA anual da base via `runAnnualYouthDevelopmentAndAI` (`1041`).
4. Ciclo anual de população mundial e aposentadorias via `runAnnualWorldPopulationCycle` (`1053`).
5. Reposição das fornadas anuais da base via `replenishAnnualYouthIntakes` (`1068`).
6. **Cálculo e aplicação inline de acesso e rebaixamento da pirâmide brasileira** diretamente em `src/engine/seasonEngine.ts` (`1080–1148`): usa `promotionMap` (`br_d→br_c`, `br_c→br_b`, `br_b→br_a`), `relegationMap` (`br_a→br_b`, `br_b→br_c`, `br_c→br_d`) e `tvMultipliers`; coleta os **3 primeiros** (`slice(0, 3)`) e os **3 últimos** (`slice(-3)`) de cada divisão de forma simultânea em `movedUp` / `movedDown`; e atualiza `leagueId`, `reputation`, `tvRightsWeekly` e `sponsorWeekly` em `nextClubs`.
7. Crédito da premiação ao clube do usuário (`balance` e `transferBudget`), envelhecimento de `owner` e `heirs` (`+1` ano), criação de `nextStandings`, `nextFixtures` e chaves de copa (`buildInitialCupBrackets`), além do lançamento financeiro `fin_prize_s${nextSeasonNum}` (`1150–1197`).
8. Construção do `nextState` (`season + 1`, `currentRound: 1`, `lastProTrainingInjurySeason`, `lastProTrainingInjuryRound: 0`, `populationSequence`), `generateRoundProposals(nextState)` e manchete de abertura (`1199–1242`).
9. Manutenção anual de captação regional (`runAnnualCaptureMaintenance`, linha `1243`).
10. Encerramento/retorno/conversão de empréstimos de fim de temporada (`processSeasonEndLoans`, linha `1245`, recebendo `relegatedClubIds` derivado de `movedDown`).
11. Ciclo anual do ecossistema de futebol (`runAnnualFootballEcosystemCycle`, linha `1250`).
12. Compromissos e bônus anuais de negociação (`processAnnualNegotiationCommitments`, linha `1257`).
13. Transição comportamental anual (`advanceBehavioralSeason`, linha `1263`).
14. Transição anual do mercado autônomo e cadeia final (`1264–1278`): `advanceAutonomousMarketSeason` → `migrateClubPresidentState` → `migratePlayerAIDialoguesState` → `migrateStaffAIState` → `migratePressAIState` → `migrateGovernanceState` → `ensureFinancialGovernanceFields` → `refreshStaffMarket`.

---

## 3.1 Delimitação do Determinismo e Fontes de Aleatoriedade

Classificação verificada diretamente por inspeção de código (varredura de `Math.random(` em `src/`, `server/` e `server.ts`, excluindo `*.test.ts`):

| Categoria | Onde ocorre no código | Comportamento |
| --- | --- | --- |
| **RNG semeado** | `src/engine/matchSeed.ts` (`deriveMatchSeed`, `createMatchRng`), `src/engine/deterministicRng.ts`, `createSeededRng` em `src/engine/playerIdentityEngine.ts`, e motores parametrizados por `worldSeed` (ex.: `worldPopulationEngine.ts`, `youthAcademyEngine.ts`, `coachLineupEngine.ts`, `matchSimulationEngine.ts`) | Reproduzível para a mesma seed e mesmo estado de entrada |
| **Aleatoriedade não semeada (`Math.random()`)** | `src/engine/seasonEngine.ts:900–901` (seleção de jogador para criação/aprofundamento de relatório passivo de olheiro); `src/engine/matchResultApplication.ts:68` (fallback de pênaltis em mata-mata quando `result.winnerClubId` está ausente e o jogo empata); `src/engine/seasonTransferActions.ts:191` (escolha do comprador em `sellUserPlayer`); `src/ai/staffAI.ts:2841, 3293` (`idNonce`); `src/App.tsx:398, 414` (geração inicial de `careerSeed`); `src/components/TitleScreen.tsx:69` (sugestão visual de nome de CEO) | Não reproduzível apenas por seed quando o respectivo caminho é executado |
| **Fluxos determinísticos condicionados a entradas/estado idênticos** | `loanEligibility.ts` (`getEligibleLoanDestinations`), `transferWindowRules.ts`, `saveMigration.ts` (`migrateParsedSave`), `matchPresentationHelper.ts`, `seasonCompetitions.ts` (ordenação/classificação/premiações), `aiActionGateway.ts` / `aiStateGuard.ts` / `aiStateTransaction.ts` | Sem RNG interno: produzem saída idêntica para entradas e estado idênticos |

---

## 4. Fluxo de Mercado, Negociações e Empréstimos

- **Janelas de mercado**: controladas por `src/engine/transferWindowRules.ts`.
- **Empréstimos (fluxo ativo de produção)**:
  1. **Descoberta de destinos**: `src/engine/loanEligibility.ts` (`getEligibleLoanDestinations`) — consumido diretamente por `src/engine/loanEngine.ts` (linhas `322` e `554`) e via fachada `footballEcosystemEngine.ts` por `src/components/TransferNegotiationModal.tsx` (linha `177`) e `evaluateManualLoanOffer`.
  2. **Termos padrão e avaliação**: `getDefaultLoanOfferTerms` e `evaluateLoanProposal` em `src/engine/loanEngine.ts` (valida vínculo, salário, relacionamento/rivalidade e limite de elenco destino `>= 26`).
  3. **Execução e monitoramento**: `executeLoanAgreement`, `processRoundLoanUpdates`, `processSeasonEndLoans`, `returnLoanedPlayerToOrigin`, `exerciseLoanBuyOption`, `declineLoanBuyOption`, `convertLoanToPermanentTransfer`.
  4. **Nota sobre limites preservados**: o teto de elenco do destino permanece `>= 26` na descoberta/avaliação (`loanEligibility.ts:62`, `loanEngine.ts:481`, `footballEcosystemEngine.ts:1637`) e `>= 27` nas rotinas de execução (`loanEngine.ts:898`, `footballEcosystemEngine.ts:1766`).
- **Transferências definitivas**: `negotiationEngine.ts` (propostas, promessas de papel, bônus, revenda) e `autonomousMarketEngine.ts` (IA global), integrados ao livro-razão de formação/solidariedade de `footballEcosystemEngine.ts`.

---

## 5. Fluxo de Governança, Finanças e Infraestrutura

- **Governança**: `governanceEngine.ts` mantém cargos, vacância (`vacantStaffRoles`) e ciclo de vida de propostas.
- **Finanças estratégicas**: `financialGovernanceEngine.ts` mantém `governance.financialPolicy`, `governance.objectives` e projetos estratégicos avançados a cada rodada (`advanceStrategicProjectsRound`).
- **Gabinete do CEO**: `ceoCabinetEngine.ts` consolida decisões bloqueantes (`getBlockingUrgentCEODecisions`), monitoradas reativamente por `src/App.tsx` (linhas `280–290`).
- **Infraestrutura e cidade natal**: `hometownEngine.ts` e `seasonRoundFinances.ts` atualizam receitas/despesas semanais e propostas locais; `youthAcademyEngine.ts` e `regionalCaptureEngine.ts` regem investimentos em base e captação.

---

## 6. Fluxo de IA Generativa e Proteção de Estado

```mermaid
sequenceDiagram
  actor User as Jogador
  participant UI as Painel de Conversa / Imprensa
  participant Ctx as aiContextBuilder.ts
  participant Guard as aiStateGuard.ts
  participant Client as aiClient.ts
  participant API as server/aiRoutes.ts
  participant Gem as server/geminiProvider.ts
  participant Val as aiResponseValidator.ts
  participant GW as aiActionGateway.ts
  participant Tx as aiStateTransaction.ts

  User->>UI: Envia mensagem / abre entrevista
  UI->>Guard: captureAIRequestGuard(state, personagem)
  UI->>Ctx: Monta contexto sanitizado + memória
  Ctx->>Client: POST /api/ai/generate
  Client->>API: Valida taskKind, schemaKey, limites (AIUsageManager)
  API->>Gem: Chama Gemini (@google/genai)
  Gem->>Val: validateStructuredResponse(schema)
  Val-->>API: Payload estruturado válido
  API-->>Client: Resposta JSON
  Client->>GW: evaluateAIActionProposals (bloqueia mutações proibidas)
  GW->>Guard: validateAIRequestGuard (rejeita estado obsoleto)
  Guard->>Tx: applyAIStateOperation (commit atômico ou descarte)
  Tx-->>UI: Novo GameState atualizado
```

---

## 7. Persistência (`src/engine/savePersistence.ts`)

| Mecanismo | Configuração / Comportamento verificado |
| --- | --- |
| Banco primário | IndexedDB: database `diretoria_saves_db` (versão `1`), object store `saves` |
| Chave de registro | `SAVE_STORAGE_KEY = 'tatica_pro_3d_save_v2'` (legada, preservada para compatibilidade) |
| Fallback | `localStorage` com a mesma chave caso IndexedDB esteja indisponível ou falhe na gravação |
| Leitura inicial (`App.tsx`) | Tenta `readLegacyLocalSave()` sincronamente no boot e `readSaveFromIndexedDB()` em `useEffect`; se só houver save legado em `localStorage`, copia para IndexedDB |
| Autosave (`App.tsx`) | Quando `screen === 'playing'`, debounce de `350 ms` via `window.setTimeout` chamando `persistSaveState(latestGameStateRef.current)` |
| Flush de encerramento | Listener `window.addEventListener('pagehide', handleFlush)` persiste imediatamente o último estado |
| Limpeza após sucesso | Quando `writeSaveToIndexedDB` retorna `true`, `localStorage.removeItem(SAVE_STORAGE_KEY)` libera cota |
| Recuperação | Botão/fluxo de continuidade em `App.tsx` (linhas `432–433`) tenta IndexedDB e cai para `readLegacyLocalSave()` |

Toda leitura (`readLegacyLocalSave`, `readSaveFromIndexedDB`) passa obrigatoriamente por `migrateParsedSave`.

---

## 8. Pipeline de Migrações (`src/engine/saveMigration.ts`)

`migrateParsedSave(parsed)` retorna `null` se o input for inválido (`isStructurallyValidSave`: exige `clubs`, `players`, `userClubId`, `town`, `owner` e `Array.isArray(cups)`) ou se ocorrer exceção.

### 8.1 Preparações pré-migração
1. Se `owner.staff` e `owner.vacantStaffRoles` estiverem ambos vazios/ausentes, cria staff inicial (`createInitialClubStaff`).
2. Se `owner.coach` existir: define `trust = 76` se ausente e aplica `ensureCoachPersonalityTraits(ensureCoachCompetencies(owner.coach))`.
3. Garante `playerTrust = {}`, `conversations` (`createInitialConversations`) e `newsFeed` (`createInitialNewsFeed`).

### 8.2 As 18 migrações na ordem canônica exata
Executadas em composição aninhada (da interna para a externa, linhas `88–120` de `src/engine/saveMigration.ts`):

1. `migrateGameStateIdentity` (`src/engine/playerIdentityEngine.ts`)
2. `migrateInjurySystemState` (`src/engine/injuryEngine.ts`)
3. `migrateYouthAcademyState` (`src/engine/youthAcademyEngine.ts`)
4. `migrateCaptureNetworkState` (`src/engine/regionalCaptureEngine.ts`)
5. `migrateYouthDevelopmentState` (`src/engine/youthDevelopmentEngine.ts`)
6. `migrateFootballEcosystemState` (`src/engine/footballEcosystemEngine.ts`)
7. `migrateScoutingState` (`src/engine/scoutingEngine.ts`)
8. `migrateNegotiationState` (`src/engine/negotiationEngine.ts`)
9. `migrateLoanSystemState` (`src/engine/loanEngine.ts`)
10. `migrateBehavioralSystemState` (`src/engine/playerBehaviorEngine.ts`)
11. `migrateAutonomousMarketState` (`src/engine/autonomousMarketEngine.ts`)
12. `migrateClubPresidentState` (`src/ai/presidentAI.ts`)
13. `migratePlayerAIDialoguesState` (`src/ai/playerAI.ts`)
14. `migrateStaffAIState` (`src/ai/staffAI.ts`)
15. `migratePressAIState` (`src/ai/pressAI.ts`)
16. `migrateGovernanceState` (`src/engine/governanceEngine.ts`)
17. `ensureFinancialGovernanceFields` (`src/engine/financialGovernanceEngine.ts`)
18. `ensureStaffMarketState` (`src/engine/staffMarketEngine.ts`)

### 8.3 Ajuste pós-migração
Se `currentRound > 1`, `governance` existir e `governance.seasonPlanCompletedSeason === undefined`, define `seasonPlanCompletedSeason: migrated.season` para não reabrir o modal de planejamento em carreiras já em andamento.
