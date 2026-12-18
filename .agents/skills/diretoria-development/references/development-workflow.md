# Fluxo Padrão de Desenvolvimento

Procedimento obrigatório para qualquer tarefa no **DIRETORIA**:

1. **Compreender a solicitação**
   - Identificar o modo pedido: Auditoria, Planejamento, Implementação, Validação ou Revisão Arquitetural.
   - Não iniciar implementação quando o pedido for apenas leitura ou planejamento.

2. **Examinar a arquitetura existente**
   - Consultar `references/architecture.md` ou `references/game-systems.md` antes de abrir vários arquivos.
   - Inspecionar somente os módulos relevantes ao escopo.

3. **Identificar o escopo exato**
   - Listar arquivos que serão lidos ou modificados.
   - Confirmar que não há duplicidade com sistemas existentes.

4. **Planejar alterações**
   - Definir contratos de integração e riscos de regressão (especialmente em `matchSimulationEngine.ts` e saves).
   - Se a tarefa for paralelizável e grande, planejar a divisão via `/swarm`.

5. **Implementar incrementalmente**
   - Fazer alterações pequenas, coesas e restritas ao escopo autorizado.
   - Preservar alterações preexistentes na árvore de trabalho.
   - Adicionar ou atualizar testes pertinentes (`*.test.ts`).

6. **Executar validações**
   - `npm run lint` (`tsc --noEmit`).
   - `npm run build` (`vite build`) quando houver mudanças em UI, tipos ou bundle.
   - Testes específicos via `npx tsx <caminho>.test.ts`.
   - Verificar compatibilidade de saves e ausência de referências residuais após remoções.

7. **Apresentar relatório**
   - Resumir o que foi encontrado/alterado, arquivos tocados e resultados reais das validações.
   - Não colar grandes blocos de código desnecessários.

8. **Aguardar autorização**
   - Não iniciar a próxima etapa nem fazer `git commit` ou `git push` sem autorização explícita do usuário.
