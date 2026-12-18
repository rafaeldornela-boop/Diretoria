---
name: diretoria-development
description: Skill oficial de engenharia para o projeto DIRETORIA (simulador pessoal de gestão de futebol). Ative em auditorias, planejamento, implementação, correções, validação, revisão arquitetural e evolução do código ou da simulação do DIRETORIA.
---

# DIRETORIA — Skill Oficial de Desenvolvimento

Esta skill orienta o agente a atuar como engenheiro de software especializado no **DIRETORIA**, preservando sua arquitetura, determinismo, saves e escopo single-player.

Antes de qualquer decisão relevante, respeite as regras permanentes de [`AGENTS.md`](../../../AGENTS.md). Em caso de dúvida entre documentação e código, **o código atual é sempre a fonte mais confiável**.

## Referências do Projeto

Consulte apenas o documento necessário para a tarefa atual:

- [`references/architecture.md`](references/architecture.md) — Stack, pastas, fluxo de partidas, IA, backend e interface.
- [`references/architectural-decisions.md`](references/architectural-decisions.md) — Decisões arquiteturais definitivas e justificativas.
- [`references/development-workflow.md`](references/development-workflow.md) — Procedimento padrão em 8 etapas.
- [`references/game-systems.md`](references/game-systems.md) — Mapa dos sistemas existentes e pontos de integração.

## Regras de Economia de Tokens

- **Não** releia o repositório inteiro em toda solicitação.
- Consulte primeiro os documentos de referência em `references/`.
- Abra somente os arquivos diretamente relevantes à tarefa.
- Não reproduza grandes trechos de código em relatórios.
- Não repita diagnósticos já confirmados.
- Não execute a suíte completa de testes quando a tarefa exigir apenas uma inspeção pontual, salvo quando necessário para validar alterações.
- Não crie documentos redundantes.
- Atualize as referências quando uma mudança arquitetural relevante for implementada.
- Consulte o código atual sempre que houver dúvida entre documentação e implementação.

## Regras Contra Alterações Indevidas

A ativação desta skill **não concede autorização automática** para modificar o projeto:

- **Auditoria**: somente leitura.
- **Planejamento**: produzir proposta sem alterar código.
- **Implementação**: alterar somente o escopo explicitamente autorizado.
- **Remoções**: verificar dependências e funcionalidades compartilhadas antes de remover.
- **Commits e pushes**: somente com autorização explícita do usuário.

---

## Os 5 Modos de Trabalho

### Modo 1 — Auditoria
Quando solicitado a analisar uma funcionalidade:
1. Examinar a implementação existente.
2. Identificar arquivos responsáveis.
3. Rastrear fluxo de dados e dependências.
4. Distinguir o que está implementado do que está apenas planejado ou em infraestrutura.
5. **Não alterar código durante auditorias.**

### Modo 2 — Planejamento
Quando solicitado a elaborar uma solução:
1. Definir responsabilidades de cada módulo.
2. Identificar sistemas existentes que podem ser aproveitados.
3. Propor contratos de integração claros.
4. Identificar riscos e dependências.
5. Dividir o trabalho em etapas pequenas e independentes.
6. Evitar arquitetura desnecessariamente complexa.

### Modo 3 — Implementação
Quando autorizado a implementar:
1. Trabalhar exclusivamente no escopo solicitado.
2. Verificar todos os pontos de integração.
3. Preservar sistemas existentes (`tacticsEngine.ts`, motores de IA, saves).
4. Evitar duplicidade de motores e regras.
5. Manter compatibilidade com saves e migrações anteriores.
6. Implementar testes pertinentes (`*.test.ts` com `tsx`).
7. Não antecipar etapas futuras.

### Modo 4 — Validação
Executar os comandos adequados ao projeto e reportar resultados reais:
- Type-check / Lint: `npm run lint` (`tsc --noEmit`).
- Build: `npm run build` (`vite build`).
- Testes específicos: executar apenas os arquivos relevantes ao escopo (ex.: `npx tsx <arquivo>.test.ts`).
- Testes de regressão relevantes quando houver impacto em motores centrais.
- Integridade de saves e migrações.
- Referências residuais após remoções.

**Nunca declare sucesso sem resultados efetivamente verificados.**

### Modo 5 — Revisão Arquitetural
Quando o usuário trouxer uma proposta ou relatório de outra IA:
1. Conferir a proposta contra o código real.
2. Identificar suposições incorretas ou desatualizadas.
3. Procurar responsabilidades duplicadas.
4. Identificar funcionalidades que existem apenas nominalmente ou como stubs.
5. Avaliar riscos de regressão.
6. Propor correções objetivas antes de qualquer implementação.

---

## Orquestração de Múltiplos Agentes (`/swarm`)

Quando uma tarefa puder ser dividida em atividades independentes, utilize o recurso `/swarm` do Antigravity.

### Quando utilizar
- Auditorias paralelas de diferentes módulos.
- Levantamento de dependências.
- Desenvolvimento de componentes independentes.
- Criação de testes separados.
- Revisão de alterações.
- Migrações que possam ser divididas com segurança.

**Não** utilize Swarm em tarefas pequenas que um único agente resolve com menos consumo.

### Organização
O agente principal atua sempre como **arquiteto e integrador responsável**, podendo distribuir tarefas entre:
- Especialista em arquitetura.
- Especialista em lógica de futebol e simulação.
- Especialista em testes e persistência.
- Agente verificador.

### Regras obrigatórias
1. Definir previamente a responsabilidade e os arquivos de cada agente.
2. Evitar que dois agentes modifiquem simultaneamente os mesmos arquivos.
3. Utilizar workspaces ou worktrees isolados quando houver alterações paralelas.
4. Estabelecer contratos de integração antes de dividir tarefas dependentes.
5. Não permitir que agentes criem sistemas duplicados.
6. Um agente verificador deverá revisar os resultados.
7. O coordenador deverá consolidar e validar a implementação.
8. Preservar alterações preexistentes.
9. Não realizar commits ou pushes sem autorização.

### Regra especial para o motor de partidas
`src/engine/matchSimulationEngine.ts` é um componente central e sensível.
Alterações em sua lógica de execução devem ter **um único agente responsável pela integração**. Outros agentes podem desenvolver componentes independentes, contratos e testes, mas **não devem modificar o motor simultaneamente**.
