# Mapa de Dependências e Integrações (`DEPENDENCY_MAP`)

Resultado da análise estática sobre os **`128` arquivos TypeScript/TSX de produção** do repositório (`src/` + `server/` + `server.ts`, excluindo `*.test.ts`).

---

## 1. Verificação de Dependências Circulares

Execução de componentes fortemente conexos (algoritmo de Tarjan) sobre o grafo real de imports e reexports:

| Tipo de grafo analisado | Arquivos | Ciclos encontrados (SCC > 1) |
| --- | ---: | ---: |
| Imports de runtime | 128 | **0** |
| Todos os imports (incl. `import type` / `export type`) | 128 | **0** |

**Status**: não existem dependências circulares em nenhuma camada do código de produção atual. A ausência de ciclos foi reforçada pelas extrações recentes (`playerEligibility.ts`, `playerBehaviorEngine.ts` como fachada, `saveMigration.ts`/`savePersistence.ts` e `loanEligibility.ts`).

**Reverificação (Etapa 7.2) e limitações do método**:
- Nova execução estática sobre os `128` arquivos de produção confirmou `0` divergências nas tabelas de Fan-In (Top 20) e Fan-Out (Top 12) e confirmou `70/70` arestas dos 3 sub-mapas Mermaid presentes como imports/reexports reais.
- *Limitação*: a análise usa parsing estático de declarações `import`/`export ... from` relativas em arquivos `.ts`/`.tsx`; ela **não** rastreia imports dinâmicos (`import()`), caminhos não relativos ou dependências resolvidas apenas em runtime.

---

## 2. Métricas de Acoplamento (Verificadas)

### 2.1 Top 20 Fan-In (módulos mais importados)

| Imports | Arquivo |
| ---: | --- |
| 106 | `src/types/game.ts` |
| 40 | `src/utils/format.ts` |
| 26 | `src/engine/injuryEngine.ts` |
| 26 | `src/engine/playerIdentityEngine.ts` |
| 26 | `src/engine/worldPopulationEngine.ts` |
| 18 | `src/ai/types.ts` |
| 17 | `src/components/CharacterPortrait.tsx` |
| 17 | `src/engine/footballEcosystemEngine.ts` |
| 17 | `src/engine/newsEngine.ts` |
| 15 | `src/engine/playerEligibility.ts` |
| 15 | `src/engine/youthAcademyEngine.ts` |
| 14 | `src/engine/tacticsEngine.ts` |
| 13 | `src/engine/governanceEngine.ts` |
| 13 | `src/engine/playerBehaviorEngine.ts` |
| 12 | `src/engine/negotiationEngine.ts` |
| 11 | `src/ai/aiStateTransaction.ts` |
| 11 | `src/components/ClubCrest.tsx` |
| 11 | `src/engine/coachDecisionInfrastructure.ts` |
| 10 | `src/engine/deterministicRng.ts` |
| 10 | `src/engine/scoutingEngine.ts` |

### 2.2 Top 12 Fan-Out (módulos que mais importam)

| Deps | Arquivo | Observação |
| ---: | --- | --- |
| 47 | `src/App.tsx` | Shell principal (`24` componentes + `23` módulos de engine/ai/types/utils) |
| 39 | `src/engine/seasonEngine.ts` | Orquestrador do ciclo de rodada e temporada |
| 23 | `src/engine/saveMigration.ts` | Pipeline canônico das 18 migrações |
| 18 | `src/ai/staffAI.ts` | Integra contexto de múltiplos departamentos |
| 18 | `src/components/PlayerDetailModal.tsx` | Modal multifuncional de atleta |
| 16 | `src/ai/index.ts` | Barrel de reexports da camada de IA |
| 14 | `src/ai/playerAI.ts` | Integra comportamento, médico e memória |
| 13 | `src/components/ConversationsView.tsx` | Hub de painéis de conversação |
| 13 | `src/engine/autonomousMarketEngine.ts` | Integra transferências, empréstimos, base e notícias |
| 13 | `src/engine/hometownEngine.ts` | Cria mundo inicial e propostas locais |
| 11 | `src/ai/pressAI.ts` | Integra imprensa, repercussão e memória |
| 11 | `src/components/BoardAndStaffView.tsx` | Gestão de diretoria, staff e governança |

---

## 3. Sub-mapa: Mercado, Empréstimos e Ecossistema

Representa exclusivamente arestas confirmadas no código (sem ciclos):

```mermaid
flowchart LR
  Auto["autonomousMarketEngine.ts"]
  Loan["loanEngine.ts"]
  Neg["negotiationEngine.ts"]
  Eco["footballEcosystemEngine.ts"]
  Elig["loanEligibility.ts"]
  TWR["transferWindowRules.ts"]
  Tac["tacticsEngine.ts"]
  Id["playerIdentityEngine.ts"]
  Pop["worldPopulationEngine.ts"]
  Modal["TransferNegotiationModal.tsx"]

  Modal --> Eco
  Auto --> Loan
  Auto --> Neg
  Auto --> Eco
  Auto --> TWR
  Loan --> Eco
  Loan --> Elig
  Loan --> Neg
  Loan --> TWR
  Loan --> Tac
  Loan --> Pop
  Neg --> Eco
  Neg --> TWR
  Neg --> Id
  Neg --> Tac
  Neg --> Pop
  Eco --> Elig
  Eco --> Id
  Eco --> Tac
  Eco --> Pop
  Elig --> Id
  Elig --> Tac
  Elig --> Pop
```

> `footballEcosystemEngine.ts` importa `loanEligibility.ts` (para uso em `evaluateManualLoanOffer`) e o reexporta como fachada compatível para `TransferNegotiationModal.tsx` e testes legados. `loanEngine.ts` consome `loanEligibility.ts` diretamente.

---

## 4. Sub-mapa: Simulação de Partidas, Treinador e Departamento Médico

```mermaid
flowchart LR
  Season["seasonEngine.ts"]
  MRA["matchResultApplication.ts"]
  MSE["matchSimulationEngine.ts"]
  CDE["coachDecisionEngine.ts"]
  CDI["coachDecisionInfrastructure.ts"]
  CLE["coachLineupEngine.ts"]
  Tac["tacticsEngine.ts"]
  Inj["injuryEngine.ts"]
  Load["physicalLoadEngine.ts"]
  RTP["returnToPlayEngine.ts"]
  MedInt["medicalIntelligenceEngine.ts"]
  Beh["playerBehaviorEngine.ts (fachada)"]
  Seed["matchSeed.ts"]

  Season --> MRA
  Season --> MSE
  Season --> CLE
  Season --> CDI
  Season --> Load
  Season --> RTP
  Season --> Inj
  Season --> Beh
  MRA --> MSE
  MRA --> Inj
  MSE --> CDE
  MSE --> CDI
  MSE --> Tac
  MSE --> Inj
  MSE --> Beh
  MSE --> Seed
  CDE --> CDI
  CDE --> Tac
  CLE --> CDI
  CLE --> Inj
  CLE --> MedInt
  CLE --> Load
  CLE --> RTP
  CLE --> Beh
  CLE --> Tac
  CLE --> Seed
```

---

## 5. Sub-mapa: Backend, IA Generativa e Governança

```mermaid
flowchart LR
  Srv["server.ts"]
  Routes["server/aiRoutes.ts"]
  Session["server/aiSessionManager.ts"]
  Prov["server/geminiProvider.ts"]
  Val["src/ai/aiResponseValidator.ts"]
  Usage["src/ai/aiUsageManager.ts"]
  AITypes["src/ai/types.ts"]
  Client["src/ai/aiClient.ts"]
  GW["src/ai/aiActionGateway.ts"]
  Guard["src/ai/aiStateGuard.ts"]
  Tx["src/ai/aiStateTransaction.ts"]
  Gov["src/engine/governanceEngine.ts"]
  FinGov["src/engine/financialGovernanceEngine.ts"]
  CEO["src/engine/ceoCabinetEngine.ts"]
  TWR["src/engine/transferWindowRules.ts"]
  PresConv["src/engine/presidentConversationEngine.ts"]

  Srv --> Routes
  Routes --> Session
  Routes --> Prov
  Routes --> Val
  Routes --> Usage
  Routes --> AITypes
  Prov --> Val
  Prov --> Usage
  Prov --> AITypes
  Session --> Usage
  Session --> AITypes
  Client -. "HTTP /api/ai" .-> Routes
  Client --> AITypes
  GW --> AITypes
  GW --> Gov
  GW --> TWR
  Guard --> PresConv
  Tx --> Guard
  CEO --> FinGov
  CEO --> Gov
  CEO --> PresConv
  FinGov --> Gov
```

---

## 6. Integrações Externas e Fronteiras

| Fronteira | Ponto de entrada | Direção | Observação |
| --- | --- | --- | --- |
| Google Gemini API | `server/geminiProvider.ts` | Backend → Externo | Chave `GEMINI_API_KEY` exclusiva no servidor (nunca prefixada com `VITE_`) |
| IndexedDB / `localStorage` | `src/engine/savePersistence.ts` | Browser ↔ Local | Chave legada `tatica_pro_3d_save_v2` |
| HTTP `/api/ai/*` | `src/ai/aiClient.ts` → `server/aiRoutes.ts` | Cliente → Backend | Payload limitado a `256kb`, validação estrita de `taskKind` e `schemaKey` |
| Persistência de uso IA | `server/aiSessionManager.ts` | Backend → FS | `FileAIUsagePersistence` (desativada em `NODE_ENV === 'test'`) |
| GitHub Actions / Pages | `.github/workflows/*.yml` | CI → Deploy | Deploy condicionado à conclusão `success` de `CI Validation` na `main` |

---

## 7. Problemas e Pontos de Atenção Encontrados (Somente Diagnóstico)

Nenhum dos itens abaixo foi alterado nesta etapa documental:

1. **Concentração de tamanho em módulos específicos**: `matchSimulationEngine.ts` (`5.334L`), `src/types/game.ts` (`3.682L`), `coachDecisionEngine.ts` (`3.626L`), `src/ai/staffAI.ts` (`3.306L`), `footballEcosystemEngine.ts` (`3.136L`), `youthDevelopmentEngine.ts` (`2.899L`), `regionalCaptureEngine.ts` (`2.892L`), `autonomousMarketEngine.ts` (`2.817L`), `negotiationEngine.ts` (`2.771L`).
2. **Acoplamento estrutural esperado em orquestradores**: `src/App.tsx` (`47` deps), `src/engine/seasonEngine.ts` (`39` deps) e `src/engine/saveMigration.ts` (`23` deps) concentram orquestração transversal.
3. **Chunk principal do build acima de 500 kB**: `vite build` emite aviso padrão de bundle único (`dist/assets/index-*.js` ~`3,11 MB`, gzip ~`784 kB`).
4. **Resíduos legados de nomenclatura**: `metadata.json` ainda menciona `"Tática Pro 3D"`, `SAVE_STORAGE_KEY` ainda é `'tatica_pro_3d_save_v2'` (mantida para compatibilidade de saves) e `/api/ai/health` retorna `phase: 'phase_1_infrastructure'`.
5. **Funções legadas de empréstimo sem chamadores em produção**: `evaluateManualLoanOffer` e `loanPlayerToClub` permanecem em `footballEcosystemEngine.ts` apenas com cobertura de testes; limites de elenco destino divergem intencionalmente (`>= 26` na descoberta/avaliação vs `>= 27` na execução).
6. **Nota desatualizada em referência existente**: `.agents/skills/diretoria-development/references/architecture.md` descreve `npm run lint` como `tsc --noEmit`, mas `package.json` atual executa `npm run typecheck` (`tsc --noEmit`) e `npm run lint` (`eslint .`).
