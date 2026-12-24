# Baseline de Validação, Desempenho e Determinismo (`VALIDATION_BASELINE`)

Registro técnico de fechamento da Frente 1 antes da implementação do elenco mínimo de 32 jogadores. Nenhum código de produção, probabilidade, RNG, seed, save ou regra de negócio foi alterado nesta etapa.

---

## 1. Referência e Escopo

- **Repositório**: `rafaeldornela-boop/Diretoria`
- **Branch de referência**: `main`
- **Commit de referência informado**: `4c5d218c3a61914deeaa69cf40e7bae01b360c01`
- **Data da execução local**: `2026-12-24`
- **Observação sobre Git local**: o diretório `.git` não está presente neste ambiente de execução (`fatal: not a git repository`). Por isso, não foi possível confirmar localmente o estado limpo da árvore, o hash de `HEAD` nem criar commit automático neste ambiente.

---

## 2. Ambiente de Execução

### 2.1 Execução local (medida nesta sessão)

- **SO / Kernel**: `Linux localhost 4.19.0-gvisor #1 SMP Sun Jan 10 15:06:54 PST 2016 x86_64 GNU/Linux`
- **CPU**: `4` núcleos
- **Memória**: `4096 MiB` total (`3232 MiB` disponíveis durante inspeção)
- **Node.js**: `v22.24.0`
- **npm**: `10.9.9`
- **Bun**: `1.4.5`
- **Vite**: `v8.4.1` (em `node_modules`; `package.json` declara `^8.3.0`)

### 2.2 GitHub Actions (`.github/workflows/ci.yml`)

- **Job `validate`**: `ubuntu-latest`, Node.js `22`, Bun `1.4.5` (`bun install --frozen-lockfile`, `typecheck`, `lint`, `test`, `build`).
- **Job `benchmark`**: `ubuntu-latest`, Node.js `22`, Bun `1.4.5` (`bun install --frozen-lockfile`, `npm run benchmark:season`).
- **Status nesta sessão**: **não executado / não consultado**. Todas as medições abaixo são **exclusivamente locais** e não devem ser confundidas com tempos de runners do GitHub Actions.

---

## 3. Instalação e Validação (`npm run validate`)

### 3.1 Instalação

| Comando | Status | Resultado | Tempo |
| --- | --- | --- | --- |
| `bun install --frozen-lockfile` | Aprovado (`exit 0`) | `Checked 335 installs across 423 packages (no changes)` | `29.00 ms` |

### 3.2 Execução completa da validação (antes do teste complementar)

| Etapa / Comando | Status | Resultado | Tempo |
| --- | --- | --- | --- |
| `npm run validate` (pipeline completo) | Aprovado (`exit 0`) | `typecheck && lint && test && build` | `266.38 s` |
| `npm run typecheck` (`tsc --noEmit`) | Aprovado (`exit 0`) | Sem erros de tipo | `3.41 s` (medição isolada) |
| `npm run lint` (`eslint .`) | Aprovado (`exit 0`) | Sem erros de lint | `14.33 s` (medição isolada) |
| `npm run test` (`node --import tsx --test 'scripts/*.test.ts' 'src/**/*.test.ts'`) | Aprovado (`exit 0`) | `67` arquivos de teste · `613` testes · `28` suítes · `613 pass` · `0 fail` · `0 cancelled` · `0 skipped` · `0 todo` | `244.87 s` (`244872.94 ms`) |
| `npm run build` (`vite build`) | Aprovado (`exit 0`) | `2175` módulos transformados | `1.50 s` |

### 3.3 Teste complementar adicionado após o baseline inicial

- Arquivo alterado: `src/engine/matchSimulationEngine.test.ts`
- Teste adicionado: `characterization: repeated simulateMatch calls with identical inputs and seed produce equivalent full results`
- Execução direcionada (`node --import tsx --test src/engine/matchSimulationEngine.test.ts`):
  - Status: Aprovado (`exit 0`)
  - Resultado: `8/8 pass`, `0 fail`, `20.95 s` (`20948.89 ms`)
  - Duração do novo teste: `707.28 ms`
  - Com esse teste complementar, o total esperado da suíte completa passa de `613` para `614` testes.

---

## 4. Alertas de Bundle Relevantes (`vite build`)

Saída do build local (`vite v8.4.1`):

| Artefato | Tamanho | Gzip |
| --- | --- | --- |
| `dist/index.html` | `1.50 kB` | `0.67 kB` |
| `dist/assets/diretoria_crest_emblem-BqmraQg-.png` | `383.01 kB` | — |
| `dist/assets/index-CJQ0yd7e.css` | `97.59 kB` | `16.24 kB` |
| `dist/assets/index-DYF9sQrH.js` | `3,176.73 kB` | `801.71 kB` |

- **Alerta emitido (`[plugin builtin:vite-reporter]`)**: `Some chunks are larger than 500 kB after minification.`
- O bundle principal JavaScript (`3,176.73 kB` minificado / `801.71 kB` gzip) é ~`6,35×` maior que o limite padrão de `500 kB` do Vite.
- Sugestões emitidas pelo bundler (code-splitting via importação dinâmica, `build.rolldownOptions.output.codeSplitting` ou ajuste de `chunkSizeWarningLimit`) **não foram aplicadas** nesta etapa para manter o escopo estrito de baseline.

---

## 5. Benchmark Isolado de Temporada (`npm run benchmark:season`)

Executado via `scripts/benchmarkSeason.ts` (não recriado), com `WORLD_SEED = 1234`, `RUN_COUNT = 3`, limite de mediana `< 20000 ms`, cada medição em processo filho isolado (`--single`).

- **Origem da medição**: local (não GitHub Actions)
- **Status**: **APROVADO** (`exit 0`, tempo total do comando: `47.95 s`)
- **Execução 1/3**: `14315.24 ms`
- **Execução 2/3**: `15009.16 ms`
- **Execução 3/3**: `15900.87 ms`
- **Mediana**: `15009.16 ms` (limite: `< 20000 ms`; margem de `4990.84 ms` / ~`24.95%` abaixo do limite)

As asserções de integridade de `benchmarkSeason.ts` confirmaram ao fim da temporada: 12 clubes na Série A, cada um com exatamente 22 jogos disputados.

---

## 6. Caracterização de Determinismo da Partida

- Varredura em `src/engine/matchSimulationEngine.ts`: **nenhuma** ocorrência de `Math.random`, `Date.now` ou `crypto.*`.
- Auditoria dos testes existentes:
  - `src/engine/matchSimulationEngine.test.ts` (teste 1) comparava `simulateMatch` vs `simulateMatchInstant`, porém verificava apenas `seed`, placar, `xG`, `events.length` e `report?.teamStats`.
  - `src/engine/coachDecisionEngine.test.ts` já verifica igualdade de `events`, `playerMatchStats`, `coachMemory`, `report.teamStats` e `report.spatial` em cenários específicos de decisão de treinador.
  - `src/engine/loanEligibility.test.ts` e `src/engine/savePersistence.test.ts` já possuem guardas explícitas de não uso de `Math.random()` em seus respectivos escopos.
- Complemento mínimo aplicado em `src/engine/matchSimulationEngine.test.ts`:
  - Duas chamadas independentes de `simulateMatch` com clones profundos (`structuredClone`) de `fixture`, `clubs` e `players`, mesma `season` e mesma `worldSeed` (`4242`).
  - Valida igualdade estrita (`strictEqual` / `deepStrictEqual`) de: `seed`, `homeGoals`/`awayGoals`, `homeXg`/`awayXg`, `winnerClubId`/`penaltiesScore`, `events`, `playerMatchStats`, `report.teamStats`, `report.players`, `report.spatial`, `report.highlights`, `report.controversies`, `report.reactions`, `report` completo e `MatchSimulationOutput` integral.

---

## 7. Auditoria e Classificação de `Math.random()`

Varredura em todo `src/`, `server/` e `server.ts` (excluindo `*.test.ts`). Não foram encontradas ocorrências em `server/` nem em `server.ts`.

> **Correção de caminho**: o arquivo `staffAI.ts` está localizado em `src/ai/staffAI.ts` (não existe `src/engine/staffAI.ts`).

### A. Aleatoriedade que altera resultados e estado esportivo/econômico

| Arquivo e linha | Contexto | Impacto e limitação |
| --- | --- | --- |
| `src/engine/seasonEngine.ts:900–901` | `advanceScoutingMissionsRound` (executado em `advanceRoundAndSimulateOthers`) escolhe `target` em `undiscovered` ou `regionCandidates` ao concluir missão passiva de olheiro. | Altera quais jogadores recebem criação ou aprofundamento de `scoutReports` ao longo da temporada. Impede determinismo integral de uma temporada completa enquanto permanecer não semeado. |
| `src/engine/seasonTransferActions.ts:191` | `sellUserPlayer` sorteia o clube comprador entre os até 8 primeiros clubes de `candidatePool`. | Altera diretamente o destino do jogador, caixa/orçamento do comprador, composição de elencos, cláusulas de revenda e notícia de venda. |
| `src/engine/matchResultApplication.ts:68` | `applyMatchResultCore`: fallback `Math.random() < 0.52` para definir `winnerClubId` e `penaltiesScore` (`5-4 pên.` / `4-5 pên.`) quando `targetBefore.isKnockout && !winnerClubId` e o jogo empata. | No fluxo oficial (`simulateMatch`), `winnerClubId` já vem preenchido para jogos eliminatórios. Porém, se um resultado parcial/legado empatado de mata-mata for aplicado sem `winnerClubId`, o desfecho deixa de ser reproduzível. |

### B. Aleatoriedade usada apenas para identificadores

| Arquivo e linha | Contexto | Impacto e limitação |
| --- | --- | --- |
| `src/ai/staffAI.ts:2841` | `idNonce: Math.random().toString(36).slice(2, 6)` em `StaffDialogueTurnPayload`. | Não afeta resultado esportivo nem econômico; apenas torna o sufixo do ID do turno de diálogo não reproduzível entre execuções. |
| `src/ai/staffAI.ts:3293` | `idNonce: Math.random().toString(36).slice(2, 6)` em `TechnicalMeetingApplyPayload`. | Mesmo efeito acima, aplicado a IDs de reuniões técnicas. |

### C. Aleatoriedade de inicialização de nova carreira

| Arquivo e linha | Contexto | Impacto e limitação |
| --- | --- | --- |
| `src/App.tsx:400` | `handleStartNewCareer`: gera `careerSeed` combinando `Math.random()` e `Date.now()`. | Intencional para diferenciar novas carreiras iniciadas pela interface. Após a criação de `worldSeed`, o restante da simulação de partida recebe a seed gerada. |
| `src/App.tsx:416` | `handleStartCustomHometown`: gera `careerSeed` combinando `Math.random()` e `Date.now()`. | Mesmo comportamento acima para criação de clube da cidade natal. |

### D. Aleatoriedade exclusivamente visual / UX

| Arquivo e linha | Contexto | Impacto e limitação |
| --- | --- | --- |
| `src/components/TitleScreen.tsx:69` | `handleSuggestName`: sorteia o próximo nome em `SUGGESTED_CEO_NAMES`. | Puramente visual/conveniência de preenchimento na tela inicial. Sem impacto em simulação, estado esportivo, econômico ou saves. |

---

## 8. Limitações Conhecidas

1. **Determinismo de partida vs. temporada**: uma partida isolada via `simulateMatch` é integralmente reproduzível para as mesmas entradas e `seed`. Entretanto, **não se deve exigir determinismo integral de uma temporada completa** enquanto os fluxos do Grupo A (`seasonEngine.ts:900–901`, `seasonTransferActions.ts:191` e o fallback `matchResultApplication.ts:68`) utilizarem `Math.random()`.
2. **Medições de CI vs. local**: não há métricas do GitHub Actions registradas neste documento; os números acima refletem exclusivamente o container local (`4` cores, `4096 MiB`, `gvisor`).
3. **Chunk JS acima de 500 kB**: `dist/assets/index-DYF9sQrH.js` com `3,176.73 kB` gera alerta no build, mantido fora do escopo desta frente.
4. **Ausência de `.git` no ambiente local**: verificação de árvore limpa e criação de commit não puderam ser executadas aqui e precisam ser feitas no ambiente com repositório Git.
