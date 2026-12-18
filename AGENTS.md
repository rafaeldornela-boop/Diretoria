# DIRETORIA — Regras Permanentes de Desenvolvimento

Este arquivo é a referência obrigatória para qualquer agente de IA que trabalhar no repositório **DIRETORIA**.

## 1. Identidade do Projeto

- **DIRETORIA** é um simulador pessoal de gestão de futebol, desenvolvido para um único jogador (**single-player**).
- Não é um aplicativo comercial, SaaS ou plataforma multiusuário.
- O foco é profundidade de simulação, inteligência dos personagens, decisões administrativas e realismo futebolístico.

## 2. Arquitetura Oficial das Partidas

- `src/engine/matchSimulationEngine.ts` é o **único motor oficial de partidas**.
- O antigo motor 3D foi **definitivamente descontinuado e removido**.
- **Não** reconstruir, reintroduzir ou criar dependências para o motor 3D.
- **Não** utilizar Three.js como requisito do sistema de partidas.
- `src/engine/tacticsEngine.ts` permanece ativo e deve ser preservado.
- O resultado, os eventos e as estatísticas devem ter uma **única fonte de verdade**.

Fluxo oficial:

```text
advanceRoundAndSimulateOthers()
  → simulateMatch()
  → MatchReport
  → PostMatchReportView
```

> Nota: `metadata.json` ainda contém o título/descrição legados mencionando "3D" (`"Tática Pro 3D"`). Trata-se de metadado residual; o motor 3D não existe mais no código-fonte nem nas dependências.

## 3. Regras de Desenvolvimento

- Examinar o código atual antes de propor ou fazer mudanças.
- Reutilizar sistemas existentes.
- Não reconstruir funcionalidades sem necessidade comprovada.
- Trabalhar em etapas pequenas e delimitadas.
- Não misturar várias grandes funcionalidades na mesma implementação.
- Preservar saves e compatibilidade com migrações anteriores.
- Não remover ou enfraquecer testes apenas para fazer a suíte passar.
- Não descartar alterações preexistentes na árvore de trabalho.
- **Não fazer `git commit` ou `git push` sem autorização explícita do usuário.**

## 4. Determinismo

- O motor de partidas deve ser reproduzível por seed (`src/engine/matchSeed.ts`).
- Não utilizar Gemini, APIs externas ou serviços generativos para determinar resultados de partidas ou decisões esportivas em tempo real.
- Utilizar os mecanismos de aleatoriedade controlada do próprio motor (`deriveMatchSeed` / `createMatchRng`).

## 5. Inteligência Artificial

- O Gemini (`@google/genai`, via backend `server/geminiProvider.ts` e `server/aiRoutes.ts`) é utilizado para inteligência generativa dos personagens, conversas, interpretação e produção narrativa.
- A IA generativa **não deve substituir** os motores determinísticos do jogo.
- Os personagens devem possuir personalidade, memória, interesses e capacidade de discordância. Não devem concordar automaticamente com o presidente.
- Toda ação com consequência sobre o estado do jogo deve passar pelos mecanismos determinísticos de validação existentes: `AIActionGateway`, `AIStateGuard` e `AIStateTransaction`.

## 6. Escopo Pessoal

- Não criar estruturas empresariais desnecessárias, autenticação complexa, escalabilidade comercial ou infraestrutura destinada a milhares de usuários.
- Priorizar estabilidade, simplicidade, qualidade de simulação e experiência de jogo.

## 7. Respeito ao Modo Solicitado

- **Auditoria** = somente leitura. Não modificar código.
- **Planejamento** = propor solução e dividir em etapas. Não modificar código.
- **Implementação** = alterar apenas o escopo explicitamente autorizado.
- **Remoções** = verificar dependências e funcionalidades compartilhadas antes de remover.

## 8. Skill Oficial do Projeto

Para tarefas de auditoria, planejamento, implementação, validação, revisão arquitetural ou uso de múltiplos agentes (`/swarm`), ative e consulte a skill:

- [`.agents/skills/diretoria-development/SKILL.md`](.agents/skills/diretoria-development/SKILL.md)
